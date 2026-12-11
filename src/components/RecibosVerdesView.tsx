import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  FileText,
  Home,
  Play,
  Square,
  RotateCcw,
  FolderOpen,
  Copy,
  Check,
  FileCheck2,
  Loader2,
  KeyRound,
  ExternalLink,
  Table2,
  ListFilter,
  Trash2,
  X,
  Calendar,
  ChevronLeft,
  ChevronRight,
  ShoppingCart,
  TrendingUp,
  Globe,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ArrowUpRight,
  Sparkles,
  SlidersHorizontal,
  ChevronDown,
  ShieldCheck,
  Lock,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Power,
  PowerOff
} from 'lucide-react';
import { type Entidade2faInfo } from './SmsBridgeCard';
import { EmpresaSelectorCombobox } from './EmpresaSelectorCombobox';
import { AssistenteImportacaoPanel } from './AssistenteImportacaoPanel';
import { TableSearchInput } from './ui/TableSearchInput';
import { matchesUniversalSearch } from '../lib/tableSearch';
import { useTableBulkSelection } from '../lib/useTableBulkSelection';
import {
  formatarUltimaExecucao,
  formatarUltimaExecucaoCompleta,
  chaveOrdenacaoExecucao,
} from '../lib/formatExecucao';
import {
  isWindowsPath,
  obterResumoDestinosConfigurados,
  garantirAcessoPastaLocalNoClique,
  hidratarSqliteNifSobDemanda,
  hidratarTodosSqlitesNifsSobDemanda,
  sincronizarSqlitesParaPastaLocal,
  sincronizarPdfsRecibosParaPastaLocal,
  sincronizarXmlLegadoParaPastaAntiga,
  lerPoliticaRetencaoRecibosVerdesLocal,
  obterAlimentarXmlLegadoAtivo,
  guardarConfigXmlLegadoNoConectorLocal,
  persistirEstadoAtivoEntidadesLocal,
  type PoliticaRetencaoRvLocal,
} from '../lib/localFsBridge';
import { getEvoSubdomainUrl } from '../lib/evoCrossAppBridge';
import { useAuth } from '../lib/auth';

interface Entidade {
  id: string;
  pb_id?: string;
  cod: string;
  nif: string;
  nif_cc?: string;
  nomecli: string;
  ativo?: boolean;
  tem_credenciais_at: boolean;
  subutilizador?: string;
  pode_executar_download?: boolean;
  pode_executar_upload?: boolean;
  em_carteira?: boolean;
}

interface MesRVInfo {
  docs: number;
  rv: number;
  rendas: number;
  baixados: number;
  anulados: number;
  base: number;
  iva: number;
  irs: number;
  selo: number;
  liquido: number;
  incompleto?: boolean;
}

interface EmpresaMatrizRV {
  meses: Record<number, MesRVInfo>;
  total_docs_ano: number;
  total_rv_ano: number;
  total_rendas_ano: number;
  total_rendas_historico: number;
  total_baixados_ano: number;
  total_anulados_ano: number;
  total_base_ano: number;
  total_iva_ano: number;
  total_irs_ano: number;
  total_selo_ano: number;
  total_liquido_ano: number;
  tem_incompletos: boolean;
  meses_incompletos: number[];
  caminho_xml: string;
  ultima_atualizacao: string;
  ultima_execucao?: string;
  ultimo_modo_execucao?: string;
}

interface UltimaExecucaoRvInfo {
  ultima_execucao?: string;
  modo?: string;
  status?: string;
  detalhe?: string;
}

interface DocumentoRVRow {
  id_documento: string;
  n_documento: string;
  atcud: string;
  tipo_doc: string;
  categoria: 'recibo_verde' | 'renda';
  situacao: string;
  nif_cliente: string;
  nome_cliente: string;
  nif_emit: string;
  nome_emit: string;
  nif_adquirente: string;
  nome_adquirente: string;
  contraparte_nif: string;
  contraparte_nome: string;
  dta_emissao: string;
  ano_emissao: number;
  mes_emissao: number;
  ano_efetivo: number;
  mes_efetivo: number;
  dta_prestacao: string;
  valor_base: number;
  valor_iva: number;
  imposto_selo: number;
  valor_irs: number;
  importancia_recebida: number;
  descricao: string;
  ativid_exercida: string;
  baixado: string;
  caminho_pdf: string;
}

interface JobProgressRV {
  jobId: string;
  nif: string;
  status: 'em_progresso' | 'concluido' | 'erro' | 'cancelado';
  percentagem: number;
  mensagem: string;
  docsAtuais: number;
  totalEsperado: number;
  tipoErro?: string;
  badgeLabel?: string;
  erro?: string;
}

const MAX_CONCURRENT_RV = 4;

interface RecibosVerdesViewProps {
  ano: number;
  onAnoChange: (ano: number) => void;
  onApiStatusChange?: (online: boolean) => void;
  modoPrivacidade?: boolean;
}

const MESES_NOMES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

export function RecibosVerdesView({
  ano,
  onAnoChange,
  onApiStatusChange,
  modoPrivacidade = false,
}: RecibosVerdesViewProps) {
  // Sub-vista ativa: 'matriz' (grelha 12 meses) ou 'documentos' (tabela detalhada de recibos verdes e rendas)
  const [vista, setVista] = useState<'matriz' | 'documentos'>('matriz');
  const [tipoFluxo, setTipoFluxo] = useState<'compras' | 'vendas'>('compras');

  // Opções de extração
  const [incluirRv, setIncluirRv] = useState<boolean>(true);
  const [incluirRendas, setIncluirRendas] = useState<boolean>(true);
  const [baixarPdfs, setBaixarPdfs] = useState<boolean>(false);
  const [reimportarTudo, setReimportarTudo] = useState<boolean>(false);
  const [gerarXmlLegado, setGerarXmlLegado] = useState<boolean>(() => obterAlimentarXmlLegadoAtivo());

  useEffect(() => {
    const syncHandler = () => {
      setGerarXmlLegado(obterAlimentarXmlLegadoAtivo());
    };
    window.addEventListener('gexcel-xml-legado-updated', syncHandler);
    window.addEventListener('gexcel-local-fs-updated', syncHandler);
    return () => {
      window.removeEventListener('gexcel-xml-legado-updated', syncHandler);
      window.removeEventListener('gexcel-local-fs-updated', syncHandler);
    };
  }, []);

  // Caminhos BdsefaturaV4 (SQLite), BdsRV (XML) e Destino PDFs (fonte única: Gestor de Entidades)
  const { token: ssoToken, currentUser } = useAuth();
  const isReadOnlyUser = currentUser?.exec_permission === 'READ_ONLY';
  const [pastaV4, setPastaV4] = useState<string>(() => obterResumoDestinosConfigurados().pastaV4);
  const [pastaBdsrv, setPastaBdsrv] = useState<string>(() => obterResumoDestinosConfigurados().pastaBdsrv);
  const [pastaPdfs, setPastaPdfs] = useState<string>(() => obterResumoDestinosConfigurados().pastaPdfs);
  const [destinoGestor, setDestinoGestor] = useState<{
    configurado_no_gestor?: boolean;
    processo_titulo?: string;
    mascara?: string;
    copias_externas?: Array<{ slot: number; ativa: boolean; pasta_destino: string }>;
    destino_principal?: string;
  } | null>(null);
  const [retencaoRv, setRetencaoRv] = useState<PoliticaRetencaoRvLocal>({
    ativo: true,
    modo: 'retencao_meses',
    mesesEfetivos: 12,
    tetoGlobalAnos: 2,
    carenciaDias: 15,
    label: '12 meses (teto 2 anos)',
  });
  const [copiadoCaminho, setCopiadoCaminho] = useState<string | null>(null);

  // Dados de Entidades e Matriz Anual
  const [entidades, setEntidades] = useState<Entidade[]>([]);
  const [matrizEmpresas, setMatrizEmpresas] = useState<Record<string, EmpresaMatrizRV>>({});
  const [ultimasExecucoesRv, setUltimasExecucoesRv] = useState<Record<string, UltimaExecucaoRvInfo>>({});
  const [senhasInvalidas, setSenhasInvalidas] = useState<Record<string, any>>({});
  const [entidades2fa, setEntidades2fa] = useState<Record<string, Entidade2faInfo>>({});
  const [pesquisaMatriz, setPesquisaMatriz] = useState<string>('');
  const [filtroAtivo, setFiltroAtivo] = useState<'ativas' | 'inativas' | 'todas'>('ativas');
  const [filtrosRapidos, setFiltrosRapidos] = useState<
    Set<'com_dados' | 'sem_dados' | 'incompletos' | 'com_erro' | 'sem_credenciais' | 'selecionadas' | 'com_2fa'>
  >(() => new Set());
  const [alterandoEstadoAtivo, setAlterandoEstadoAtivo] = useState<boolean>(false);
  const [undoToast, setUndoToast] = useState<{
    mensagem: string;
    items: Array<{ nif: string; pb_id?: string }>;
    ativoAnterior: boolean;
  } | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const [selecionadas, setSelecionadas] = useState<Set<string>>(new Set());
  const [nifMatrizFiltro, setNifMatrizFiltro] = useState<string>('');
  const [carregandoMatriz, setCarregandoMatriz] = useState<boolean>(false);
  const [apiOnlineLocal, setApiOnlineLocal] = useState<boolean | null>(null);
  const [assistenteAberto, setAssistenteAberto] = useState<boolean>(() => localStorage.getItem('gexcel_rv_assistente_fechado') !== 'true');
  const [passoAssistente, setPassoAssistente] = useState<1 | 2 | 3 | 4>(1);
  const [opcoesPopoverAberto, setOpcoesPopoverAberto] = useState<boolean>(false);
  const [caminhoDestinoLocal, setCaminhoDestinoLocal] = useState<string>(
    () => obterResumoDestinosConfigurados().pastaV4
  );

  const abrirAssistente = () => {
    setVista('matriz');
    setAssistenteAberto(true);
    localStorage.setItem('gexcel_rv_assistente_fechado', 'false');
  };

  const fecharAssistente = () => {
    setAssistenteAberto(false);
    localStorage.setItem('gexcel_rv_assistente_fechado', 'true');
  };

  useEffect(() => {
    const carregarRetencao = () => {
      void lerPoliticaRetencaoRecibosVerdesLocal().then(setRetencaoRv);
    };
    carregarRetencao();
    const onFsUpdated = () => {
      const resumo = obterResumoDestinosConfigurados();
      setCaminhoDestinoLocal(resumo.pastaV4);
      setPastaV4(resumo.pastaV4);
      setPastaBdsrv(resumo.pastaBdsrv);
      setPastaPdfs(resumo.pastaPdfs);
      carregarRetencao();
    };
    window.addEventListener('gexcel-local-fs-updated', onFsUpdated);
    return () => window.removeEventListener('gexcel-local-fs-updated', onFsUpdated);
  }, []);

  const mapaEntidades = useMemo(() => {
    const map = new Map<string, string>();
    for (const ent of entidades) {
      const n = (ent.nif || '').trim();
      const ncc = (ent.nif_cc || '').trim();
      if (n && ent.nomecli) map.set(n, ent.nomecli);
      if (ncc && ent.nomecli) map.set(ncc, ent.nomecli);
    }
    return map;
  }, [entidades]);

  const resolverNomeEntidade = useCallback(
    (nif: string, fallback?: string) => {
      const n = (nif || '').trim();
      return mapaEntidades.get(n) || fallback || `Entidade ${n}`;
    },
    [mapaEntidades]
  );

  // Ordenação da Matriz
  const [sortColMatriz, setSortColMatriz] = useState<string>('total_docs_ano');
  const [sortDirMatriz, setSortDirMatriz] = useState<'asc' | 'desc'>('desc');

  // Jobs de Extração em Curso e Fila em Lotes de 4
  const [jobsPorNif, setJobsPorNif] = useState<Record<string, JobProgressRV>>({});
  const [batchNifs, setBatchNifs] = useState<Set<string>>(new Set());
  const [pendingNifs, setPendingNifs] = useState<Set<string>>(new Set());
  const [extraindoLote, setExtraindoLote] = useState<boolean>(false);
  const [loginEmCurso, setLoginEmCurso] = useState<string | null>(null);
  const [loginStatusMsg, setLoginStatusMsg] = useState<{ tipo: 'sucesso' | 'erro' | 'info'; texto: string } | null>(null);
  const pollingRef = useRef<number | null>(null);
  const syncedJobIdsRef = useRef<Set<string>>(new Set());
  const pendingQueueRef = useRef<Entidade[]>([]);
  const activeJobsMapRef = useRef<Record<string, string>>({});
  const dispatchInFlightRef = useRef<number>(0);
  const abortBatchRef = useRef<boolean>(false);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);

  // Estado da Consulta Detalhada de Documentos
  const hoje = new Date();
  const anoAtual = hoje.getFullYear();
  const mesAtual = hoje.getMonth() + 1;

  const [nifDetalhe, setNifDetalhe] = useState<string>('');
  const [mesDetalhe, setMesDetalhe] = useState<number>(0); // 0 = Todos os meses
  const [trimestreDetalhe, setTrimestreDetalhe] = useState<number | null>(null);
  const [filtroTemporalAtivo, setFiltroTemporalAtivo] = useState<'ano_todo' | 'mes' | 'trimestre' | 'manual'>('ano_todo');
  const [dataInicioDetalhe, setDataInicioDetalhe] = useState<string>(`${ano}-01-01`);
  const [dataFimDetalhe, setDataFimDetalhe] = useState<string>(`${ano}-12-31`);
  const [categoriaDetalhe, setCategoriaDetalhe] = useState<'todos' | 'rv' | 'rendas'>('todos');
  const [situacaoDetalhe, setSituacaoDetalhe] = useState<string>('');
  const [apenasAnoEmissao, setApenasAnoEmissao] = useState<boolean>(true);
  const [pesquisaDetalhe, setPesquisaDetalhe] = useState<string>('');
  const [documentos, setDocumentos] = useState<DocumentoRVRow[]>([]);
  const [resumoDetalhe, setResumoDetalhe] = useState({
    total_documentos: 0,
    total_rv: 0,
    total_rendas: 0,
    total_anulados: 0,
    total_pdfs_baixados: 0,
    soma_base: 0,
    soma_iva: 0,
    soma_irs: 0,
    soma_selo: 0,
    soma_liquido: 0,
  });
  const [carregandoDetalhe, setCarregandoDetalhe] = useState<boolean>(false);
  const [sortColDetalhe, setSortColDetalhe] = useState<string>('dta_emissao');
  const [sortDirDetalhe, setSortDirDetalhe] = useState<'asc' | 'desc'>('desc');

  // Sincronizar datas do filtro temporal quando o ano muda
  useEffect(() => {
    if (filtroTemporalAtivo === 'ano_todo') {
      setDataInicioDetalhe(`${ano}-01-01`);
      setDataFimDetalhe(`${ano}-12-31`);
    } else if (filtroTemporalAtivo === 'mes' && mesDetalhe > 0) {
      const ultimoDia = new Date(ano, mesDetalhe, 0).getDate();
      setDataInicioDetalhe(`${ano}-${String(mesDetalhe).padStart(2, '0')}-01`);
      setDataFimDetalhe(`${ano}-${String(mesDetalhe).padStart(2, '0')}-${String(ultimoDia).padStart(2, '0')}`);
    } else if (filtroTemporalAtivo === 'trimestre' && trimestreDetalhe) {
      const mIni = (trimestreDetalhe - 1) * 3 + 1;
      const mFim = trimestreDetalhe * 3;
      const ultimoDia = new Date(ano, mFim, 0).getDate();
      setDataInicioDetalhe(`${ano}-${String(mIni).padStart(2, '0')}-01`);
      setDataFimDetalhe(`${ano}-${String(mFim).padStart(2, '0')}-${String(ultimoDia).padStart(2, '0')}`);
    }
  }, [ano, filtroTemporalAtivo, mesDetalhe, trimestreDetalhe]);

  const formatarMoeda = (val: number) =>
    (val || 0).toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const ofuscarNome = (nome: string, nif: string) => {
    if (!modoPrivacidade) return nome;
    return `Entidade Demo ${nif.slice(-4)}, Lda`;
  };

  const ofuscarNif = (nif: string) => {
    if (!modoPrivacidade || !nif) return nif;
    return `599${nif.slice(3)}`;
  };

  // 1. Carregar configurações e entidades
  const carregarConfigEEntidades = useCallback(async () => {
    try {
      const [resCfg, resEnt] = await Promise.all([
        fetch('http://127.0.0.1:8015/api/recibos-verdes/config'),
        fetch('http://127.0.0.1:8015/api/entidades?incluir_inativas=1'),
      ]);
      if (resCfg.ok) {
        const cfg = await resCfg.json();
        const resumoLocal = obterResumoDestinosConfigurados();
        const v4Final = isWindowsPath(cfg.pasta_v4) && !resumoLocal.evogexConfirmado ? cfg.pasta_v4 : resumoLocal.pastaV4;
        const bdsrvFinal = isWindowsPath(cfg.pasta_bdsrv) && !resumoLocal.antigaConfirmada ? cfg.pasta_bdsrv : resumoLocal.pastaBdsrv;
        const pdfsFinal = isWindowsPath(cfg.pasta_pdfs) && !resumoLocal.evogexConfirmado ? cfg.pasta_pdfs : resumoLocal.pastaPdfs;
        setPastaV4(v4Final);
        setPastaBdsrv(bdsrvFinal);
        setPastaPdfs(pdfsFinal);
        if (cfg.destino_gestor) {
          setDestinoGestor(cfg.destino_gestor);
        }
        if (
          typeof cfg.alimentar_xml_legado === 'boolean' &&
          localStorage.getItem('gexcel_alimentar_xml_legado') === null
        ) {
          setGerarXmlLegado(cfg.alimentar_xml_legado);
          localStorage.setItem('gexcel_alimentar_xml_legado', String(cfg.alimentar_xml_legado));
        }
        onApiStatusChange?.(true);
        setApiOnlineLocal(true);
      }
      if (resEnt.ok) {
        const dataEnt = await resEnt.json();
        setEntidades(dataEnt.entidades || []);
      }
    } catch {
      onApiStatusChange?.(false);
      setApiOnlineLocal(false);
    }
  }, [onApiStatusChange]);

  // 2. Carregar Matriz Anual RV
  const carregarMatriz = useCallback(async (silencioso?: boolean) => {
    const silent = silencioso === true;
    if (!silent) {
      setCarregandoMatriz(true);
    }
    try {
      if (!silent) {
        await hidratarTodosSqlitesNifsSobDemanda();
      }
      const res = await fetch(`http://127.0.0.1:8015/api/recibos-verdes/matriz/${ano}?tipo=${tipoFluxo}`);
      if (res.ok) {
        const data = await res.json();
        setMatrizEmpresas(data.empresas || {});
        setUltimasExecucoesRv(data.ultimas_execucoes || {});
        setSenhasInvalidas(data.senhas_invalidas || {});
        setEntidades2fa(data.entidades_2fa || {});
        const resumoLocal = obterResumoDestinosConfigurados();
        setPastaV4(isWindowsPath(data.pasta_v4) && !resumoLocal.evogexConfirmado ? data.pasta_v4 : resumoLocal.pastaV4);
        setPastaBdsrv(isWindowsPath(data.pasta_bdsrv) && !resumoLocal.antigaConfirmada ? data.pasta_bdsrv : resumoLocal.pastaBdsrv);
        if (
          typeof data.alimentar_xml_legado === 'boolean' &&
          localStorage.getItem('gexcel_alimentar_xml_legado') === null
        ) {
          setGerarXmlLegado(data.alimentar_xml_legado);
          localStorage.setItem('gexcel_alimentar_xml_legado', String(data.alimentar_xml_legado));
        }
        const pdfsFinal = isWindowsPath(data.pasta_pdfs) && !resumoLocal.evogexConfirmado ? data.pasta_pdfs : resumoLocal.pastaPdfs;
        setPastaPdfs(pdfsFinal);
        onApiStatusChange?.(true);
      }
    } catch {
      onApiStatusChange?.(false);
    } finally {
      if (!silent) {
        setCarregandoMatriz(false);
      }
    }
  }, [ano, tipoFluxo, onApiStatusChange]);

  // 3. Carregar Documentos Detalhados
  const carregarDocumentos = useCallback(async () => {
    setCarregandoDetalhe(true);
    try {
      if (nifDetalhe) {
        await hidratarSqliteNifSobDemanda(nifDetalhe);
      } else {
        await hidratarTodosSqlitesNifsSobDemanda();
      }
      const params = new URLSearchParams();
      params.set('tipo', tipoFluxo);
      params.set('ano', String(ano));
      if (nifDetalhe) params.set('nif', nifDetalhe);
      if (filtroTemporalAtivo === 'mes' && mesDetalhe > 0) params.set('mes', String(mesDetalhe));
      params.set('categoria', categoriaDetalhe);
      if (situacaoDetalhe) params.set('situacao', situacaoDetalhe);
      params.set('apenas_ano_emissao', String(apenasAnoEmissao));
      if (pesquisaDetalhe.trim()) params.set('pesquisa', pesquisaDetalhe.trim());
      params.set('ordenar_por', sortColDetalhe);
      params.set('ordem', sortDirDetalhe);
      params.set('limite', filtroTemporalAtivo === 'trimestre' || filtroTemporalAtivo === 'manual' ? '2000' : '500');

      const res = await fetch(`http://127.0.0.1:8015/api/recibos-verdes/consultar?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setDocumentos(data.linhas || []);
        setResumoDetalhe({
          total_documentos: data.total_documentos || 0,
          total_rv: data.total_rv || 0,
          total_rendas: data.total_rendas || 0,
          total_anulados: data.total_anulados || 0,
          total_pdfs_baixados: data.total_pdfs_baixados || 0,
          soma_base: data.soma_base || 0,
          soma_iva: data.soma_iva || 0,
          soma_irs: data.soma_irs || 0,
          soma_selo: data.soma_selo || 0,
          soma_liquido: data.soma_liquido || 0,
        });
        onApiStatusChange?.(true);
      }
    } catch {
      onApiStatusChange?.(false);
    } finally {
      setCarregandoDetalhe(false);
    }
  }, [ano, tipoFluxo, nifDetalhe, filtroTemporalAtivo, mesDetalhe, categoriaDetalhe, situacaoDetalhe, apenasAnoEmissao, pesquisaDetalhe, sortColDetalhe, sortDirDetalhe, onApiStatusChange]);

  const documentosFiltrados = useMemo(() => {
    if (filtroTemporalAtivo !== 'trimestre' && filtroTemporalAtivo !== 'manual') {
      return documentos;
    }
    return documentos.filter(doc => {
      const dt = (doc.dta_emissao || '').slice(0, 10);
      if (!dt) return false;
      if (dataInicioDetalhe && dt < dataInicioDetalhe) return false;
      if (dataFimDetalhe && dt > dataFimDetalhe) return false;
      return true;
    });
  }, [documentos, filtroTemporalAtivo, dataInicioDetalhe, dataFimDetalhe]);

  const resumoExibido = useMemo(() => {
    if (filtroTemporalAtivo !== 'trimestre' && filtroTemporalAtivo !== 'manual') {
      return resumoDetalhe;
    }
    let total_rv = 0;
    let total_rendas = 0;
    let total_anulados = 0;
    let total_pdfs_baixados = 0;
    let soma_base = 0;
    let soma_iva = 0;
    let soma_irs = 0;
    let soma_selo = 0;
    let soma_liquido = 0;

    for (const d of documentosFiltrados) {
      if (d.tipo_doc === 'RECIBO-RENDA') total_rendas++;
      else total_rv++;
      if ((d.situacao || '').toLowerCase().includes('anulado')) total_anulados++;
      if (d.baixado === 'sim' && d.caminho_pdf) total_pdfs_baixados++;
      soma_base += d.valor_base || 0;
      soma_iva += d.valor_iva || 0;
      soma_irs += d.valor_irs || 0;
      soma_selo += d.imposto_selo || 0;
      soma_liquido += d.importancia_recebida || 0;
    }

    return {
      total_documentos: documentosFiltrados.length,
      total_rv,
      total_rendas,
      total_anulados,
      total_pdfs_baixados,
      soma_base,
      soma_iva,
      soma_irs,
      soma_selo,
      soma_liquido,
    };
  }, [filtroTemporalAtivo, documentosFiltrados, resumoDetalhe]);

  useEffect(() => {
    carregarConfigEEntidades();
  }, [carregarConfigEEntidades]);

  useEffect(() => {
    carregarMatriz();
  }, [carregarMatriz]);

  useEffect(() => {
    if (vista === 'documentos') {
      carregarDocumentos();
    }
  }, [vista, carregarDocumentos]);

  const hasBatchOrActive = useMemo(
    () =>
      Object.values(jobsPorNif).some(j => j.status === 'em_progresso') ||
      pendingNifs.size > 0,
    [jobsPorNif, pendingNifs]
  );

  // 4. Polling Leve em Lote Único (POST /api/extracao/status-lote) + Avanço de Fila (máx. 4 simultâneas)
  useEffect(() => {
    if (!hasBatchOrActive) {
      setExtraindoLote(false);
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
      return;
    }

    setExtraindoLote(true);
    let pollingInFlight = false;

    const poll = async () => {
      if (pollingInFlight) return;
      const entriesAtivas = Object.entries(activeJobsMapRef.current);
      if (entriesAtivas.length === 0) {
        if (pendingQueueRef.current.length > 0 && !abortBatchRef.current) {
          void despacharRef.current();
        }
        return;
      }

      pollingInFlight = true;
      try {
        const jobIds = entriesAtivas.map(([, jid]) => jid);
        const jidToNif = new Map<string, string>(entriesAtivas.map(([nif, jid]) => [jid, nif]));
        let statusMap: Record<string, any> | null = null;
        let missingIds: string[] = [];

        try {
          const resLote = await fetch('http://127.0.0.1:8015/api/extracao/status-lote', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ job_ids: jobIds }),
            signal: AbortSignal.timeout(10000),
          });
          if (resLote.ok) {
            const dLote = await resLote.json();
            statusMap = dLote?.jobs || {};
            missingIds = Array.isArray(dLote?.missing) ? dLote.missing : [];
          }
        } catch {
          statusMap = null;
        }

        // Fallback individual caso status-lote falhe transitoriamente
        if (!statusMap) {
          statusMap = {};
          await Promise.all(
            entriesAtivas.map(async ([nif, jid]) => {
              try {
                const res = await fetch(`http://127.0.0.1:8015/api/extracao/status/${jid}?leve=true`, {
                  signal: AbortSignal.timeout(8000),
                });
                if (res.ok) {
                  statusMap![jid] = await res.json();
                } else if (res.status === 404) {
                  missingIds.push(jid);
                }
              } catch {
                // ignora falha pontual de polling
              }
              void nif;
            })
          );
        }

        let algumTerminou = false;
        const nifsConcluidos: string[] = [];
        const updates: Record<string, JobProgressRV> = {};

        for (const jid of missingIds) {
          const nifMiss = jidToNif.get(jid);
          if (nifMiss) {
            delete activeJobsMapRef.current[nifMiss];
            updates[nifMiss] = {
              jobId: jid,
              nif: nifMiss,
              status: 'erro',
              percentagem: 0,
              mensagem: 'Tarefa expirada ou interrompida no servidor.',
              docsAtuais: 0,
              totalEsperado: 0,
              badgeLabel: 'Expirado',
            };
            algumTerminou = true;
          }
        }

        for (const [jid, st] of Object.entries(statusMap)) {
          const nifJob = jidToNif.get(jid) || String(st?.nif || '').trim();
          if (!nifJob) continue;
          const novoStatus: JobProgressRV['status'] =
            st.status === 'concluido'
              ? 'concluido'
              : st.status === 'erro'
                ? 'erro'
                : st.status === 'cancelado' || st.status === 'interrompido'
                  ? 'cancelado'
                  : 'em_progresso';

          if (novoStatus !== 'em_progresso') {
            algumTerminou = true;
            delete activeJobsMapRef.current[nifJob];
          }
          if (novoStatus === 'concluido' && !syncedJobIdsRef.current.has(jid)) {
            syncedJobIdsRef.current.add(jid);
            nifsConcluidos.push(nifJob);
          }
          updates[nifJob] = {
            jobId: jid,
            nif: nifJob,
            status: novoStatus,
            percentagem: novoStatus === 'concluido' ? 100 : Number(st.percentagem || 0),
            mensagem: String(st.mensagem || ''),
            docsAtuais: Number(st.docs_atuais || 0),
            totalEsperado: Number(st.total_esperado || 0),
            tipoErro: st.tipo_erro,
            badgeLabel: st.badge_label,
            erro: st.erro,
          };
        }

        if (Object.keys(updates).length > 0) {
          setJobsPorNif(prev => ({ ...prev, ...updates }));
        }

        if (algumTerminou) {
          if (nifsConcluidos.length > 0) {
            await Promise.all(
              nifsConcluidos.map(async (n) => {
                await sincronizarSqlitesParaPastaLocal(n, false);
                if (obterAlimentarXmlLegadoAtivo()) {
                  await sincronizarXmlLegadoParaPastaAntiga(n, false);
                }
                if (baixarPdfs) {
                  await sincronizarPdfsRecibosParaPastaLocal(n, false);
                }
              })
            );
          }
          void carregarMatriz(true);
          if (vista === 'documentos') void carregarDocumentos();
          if (pendingQueueRef.current.length > 0 && !abortBatchRef.current) {
            void despacharRef.current();
          }
        }
      } finally {
        pollingInFlight = false;
      }
    };

    const initialTimer = window.setTimeout(() => {
      void poll();
    }, 350);
    const timer = window.setInterval(() => {
      void poll();
    }, 1200);
    pollingRef.current = timer;
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(timer);
      pollingRef.current = null;
    };
  }, [hasBatchOrActive, carregarMatriz, carregarDocumentos, vista, baixarPdfs]);

  // 5. Funções Auxiliares de Caminho e Explorador do Windows
  const abrirNoExplorador = async (caminho: string) => {
    if (!caminho) return;
    try {
      const res = await fetch('http://127.0.0.1:8015/api/sistema/abrir-explorador', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caminho }),
      });
      if (res.ok) {
        const d = await res.json().catch(() => null);
        if ((d?.status === 'ok' || d?.status === 'sucesso') && d?.origem !== 'cloud') return;
      }
    } catch {}
    copiarEndereco(caminho);
  };

  const copiarEndereco = (caminho: string) => {
    if (!caminho) return;
    navigator.clipboard.writeText(caminho);
    setCopiadoCaminho(caminho);
    setTimeout(() => setCopiadoCaminho(null), 2000);
  };

  const gestorDestinosUrl = `${getEvoSubdomainUrl('entidades')}/?tab=configuracoes${ssoToken ? `&sso=${encodeURIComponent(ssoToken)}` : ''}`;

  const toggleGerarXmlLegado = async (novoValor: boolean) => {
    setGerarXmlLegado(novoValor);
    void guardarConfigXmlLegadoNoConectorLocal({ ativo: novoValor });
    try {
      await fetch('http://127.0.0.1:8015/api/app/config/xml-legado', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alimentar_xml_legado: novoValor }),
      });
    } catch {}
  };

  // 6. Disparo de Extração (Individual ou Fila Controlada em Lotes de 4)
  const iniciarExtracaoEntidade = async (ent: Entidade, skipFsCheck = false): Promise<boolean> => {
    if (!incluirRv && !incluirRendas) {
      if (!skipFsCheck) {
        alert('Selecione pelo menos um tipo de documento (Recibos Verdes ou Recibos de Renda).');
      }
      return false;
    }

    const nif = (ent.nif || '').trim();
    if (!nif) return false;

    if (pendingQueueRef.current.some(item => item.nif === nif)) {
      pendingQueueRef.current = pendingQueueRef.current.filter(item => item.nif !== nif);
      setPendingNifs(prev => {
        if (!prev.has(nif)) return prev;
        const next = new Set(prev);
        next.delete(nif);
        return next;
      });
    }

    if (!skipFsCheck) {
      setBatchNifs(prev => {
        if (prev.has(nif)) return prev;
        const next = new Set(prev);
        next.add(nif);
        return next;
      });
      if (typeof window !== 'undefined' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
        await garantirAcessoPastaLocalNoClique();
      }
    }

    if (senhasInvalidas[nif]) {
      setJobsPorNif(prev => ({
        ...prev,
        [nif]: {
          jobId: `blocked_pwd_${nif}`,
          nif,
          status: 'erro',
          percentagem: 0,
          mensagem: `Senha recusada pela AT (${senhasInvalidas[nif]})`,
          docsAtuais: 0,
          totalEsperado: 0,
          tipoErro: 'senha_invalida',
          badgeLabel: 'Senha Inválida',
        },
      }));
      return false;
    }

    if (entidades2fa[nif]?.estado === 'bloqueado_2fa') {
      setJobsPorNif(prev => ({
        ...prev,
        [nif]: {
          jobId: `blocked_2fa_${nif}`,
          nif,
          status: 'erro',
          percentagem: 0,
          mensagem: '2FA Bloqueado (proteção automática ativa)',
          docsAtuais: 0,
          totalEsperado: 0,
          tipoErro: 'bloqueado_2fa',
          badgeLabel: '2FA Bloqueado',
        },
      }));
      return false;
    }

    setJobsPorNif(prev => ({
      ...prev,
      [nif]: {
        jobId: `starting_${nif}`,
        nif,
        status: 'em_progresso',
        percentagem: 5,
        mensagem: 'A preparar sessão local e iniciar...',
        docsAtuais: 0,
        totalEsperado: 0,
      },
    }));

    try {
      await hidratarSqliteNifSobDemanda(nif);
      const res = await fetch('http://127.0.0.1:8015/api/recibos-verdes/iniciar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nif,
          nome_entidade: ent.nomecli,
          ano,
          tipo: tipoFluxo,
          incluir_rv: incluirRv,
          incluir_rendas: incluirRendas,
          baixar_pdfs: baixarPdfs,
          pasta_pdfs: pastaPdfs,
          id_contab: ent.cod || '',
          reimportar_tudo: reimportarTudo,
          gerar_xml_legado: gerarXmlLegado,
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (res.ok) {
        const data = await res.json();
        activeJobsMapRef.current[nif] = data.job_id;
        setJobsPorNif(prev => ({
          ...prev,
          [nif]: {
            jobId: data.job_id,
            nif,
            status: 'em_progresso',
            percentagem: 5,
            mensagem: 'A iniciar extração...',
            docsAtuais: 0,
            totalEsperado: 0,
          },
        }));
        return true;
      }
      const errData = await res.json().catch(() => ({}));
      const msgErro = errData?.detail?.mensagem || errData?.detail || 'Falha ao iniciar tarefa.';
      setJobsPorNif(prev => ({
        ...prev,
        [nif]: {
          jobId: `err_${nif}`,
          nif,
          status: 'erro',
          percentagem: 0,
          mensagem: String(msgErro),
          docsAtuais: 0,
          totalEsperado: 0,
          badgeLabel: 'Erro AT',
          erro: String(msgErro),
        },
      }));
      return false;
    } catch (err: any) {
      const netMsg = err?.message || 'Falha de ligação ao servidor';
      setJobsPorNif(prev => ({
        ...prev,
        [nif]: {
          jobId: `net_${nif}`,
          nif,
          status: 'erro',
          percentagem: 0,
          mensagem: netMsg,
          docsAtuais: 0,
          totalEsperado: 0,
          badgeLabel: 'Erro Rede',
          erro: netMsg,
        },
      }));
      return false;
    }
  };

  const despacharProximosDoLote = async () => {
    if (abortBatchRef.current || pendingQueueRef.current.length === 0) return;
    const emCurso = Object.keys(activeJobsMapRef.current).length + dispatchInFlightRef.current;
    const vagas = Math.max(0, MAX_CONCURRENT_RV - emCurso);
    if (vagas <= 0) return;

    const lote = pendingQueueRef.current.splice(0, vagas);
    if (lote.length === 0) return;

    const loteNifs = new Set(lote.map(e => e.nif));
    setPendingNifs(prev => {
      const next = new Set(prev);
      for (const n of loteNifs) next.delete(n);
      return next;
    });

    dispatchInFlightRef.current += lote.length;
    let houveFalha = false;
    try {
      const resultados = await Promise.all(lote.map(ent => iniciarExtracaoEntidade(ent, true)));
      houveFalha = resultados.some(ok => !ok);
    } finally {
      dispatchInFlightRef.current = Math.max(0, dispatchInFlightRef.current - lote.length);
    }
    if (houveFalha && pendingQueueRef.current.length > 0 && !abortBatchRef.current) {
      void despacharRef.current();
    }
  };

  const despacharRef = useRef(despacharProximosDoLote);
  despacharRef.current = despacharProximosDoLote;

  const handleAcao2fa = async (nif: string, acao: 'autorizar_sms' | 'bloquear' | 'limpar') => {
    if (!nif) return;
    try {
      const res = await fetch(`http://127.0.0.1:8015/api/entidades-2fa/${nif}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acao }),
      });
      if (res.ok) {
        const data = await res.json();
        setEntidades2fa(data.entidades_2fa || {});
        if (acao !== 'bloquear') {
          setJobsPorNif(prev => {
            const next = { ...prev };
            delete next[nif];
            return next;
          });
        }
        await sincronizarSqlitesParaPastaLocal(undefined, false);
      }
    } catch {}
  };

  const iniciarExtracaoSelecionadas = async () => {
    if (!incluirRv && !incluirRendas) {
      alert('Selecione pelo menos um tipo de documento (Recibos Verdes ou Recibos de Renda).');
      return;
    }
    const listaAlvo = linhasMatriz.filter(e => selecionadas.has(e.nif) && e.ativo !== false);
    if (listaAlvo.length === 0) return;
    if (typeof window !== 'undefined' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      await garantirAcessoPastaLocalNoClique();
    }

    abortBatchRef.current = false;
    const alvoNifs = new Set(listaAlvo.map(e => e.nif));
    pendingQueueRef.current = [...listaAlvo];
    setJobsPorNif(prev => {
      const next: Record<string, JobProgressRV> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (v.status === 'em_progresso' && !alvoNifs.has(k)) {
          next[k] = v;
        }
      }
      return next;
    });
    setBatchNifs(alvoNifs);
    setPendingNifs(new Set(alvoNifs));
    tableScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    void despacharProximosDoLote();
  };

  const pararTodasExtracoes = async () => {
    abortBatchRef.current = true;
    const nifsNaFila = new Set(pendingQueueRef.current.map(e => e.nif));
    pendingQueueRef.current = [];
    setPendingNifs(new Set());
    activeJobsMapRef.current = {};
    try {
      await fetch('http://127.0.0.1:8015/api/extracao/parar-tudo', { method: 'POST' });
    } catch {}
    setJobsPorNif(prev => {
      const next = { ...prev };
      for (const k of Object.keys(next)) {
        if (next[k].status === 'em_progresso') {
          next[k] = { ...next[k], status: 'cancelado', mensagem: 'Interrompido pelo utilizador' };
        }
      }
      for (const nf of nifsNaFila) {
        if (!next[nf]) {
          next[nf] = {
            jobId: `cancelled_${nf}`,
            nif: nf,
            status: 'cancelado',
            percentagem: 0,
            mensagem: 'Removido da fila',
            docsAtuais: 0,
            totalEsperado: 0,
          };
        }
      }
      return next;
    });
  };

  const handlePararJobIndividual = async (nif: string, jobId: string) => {
    delete activeJobsMapRef.current[nif];
    try {
      if (jobId && !jobId.startsWith('starting_')) {
        await fetch(`http://127.0.0.1:8015/api/extracao/parar/${jobId}`, { method: 'POST' });
      }
    } catch {}
    setJobsPorNif(prev => ({
      ...prev,
      [nif]: {
        ...(prev[nif] || { jobId, nif, percentagem: 0, docsAtuais: 0, totalEsperado: 0 }),
        status: 'cancelado',
        mensagem: 'Cancelado pelo utilizador',
      },
    }));
    if (pendingQueueRef.current.length > 0 && !abortBatchRef.current) {
      void despacharProximosDoLote();
    }
  };

  const handleRemoverDaFila = (nif: string) => {
    pendingQueueRef.current = pendingQueueRef.current.filter(item => item.nif !== nif);
    setPendingNifs(prev => {
      const next = new Set(prev);
      next.delete(nif);
      return next;
    });
    setBatchNifs(prev => {
      const next = new Set(prev);
      next.delete(nif);
      return next;
    });
  };

  const limparEstadosLote = () => {
    setBatchNifs(new Set());
    setJobsPorNif(prev => {
      const next: Record<string, JobProgressRV> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (v.status === 'em_progresso') {
          next[k] = v;
        }
      }
      return next;
    });
  };

  const abrirPortalBrowser = async (nif: string, nomeEmpresa?: string) => {
    if (loginEmCurso) return;
    setLoginEmCurso(nif);
    setLoginStatusMsg({ tipo: 'info', texto: `A iniciar sessão de Recibos Verdes no navegador para ${nomeEmpresa || nif}...` });

    try {
      const res = await fetch('http://127.0.0.1:8015/api/efatura/login-browser', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nif, canal: 'auto', destino: 'recibos_verdes' }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: 'Falha na comunicação com a API.' }));
        setLoginStatusMsg({ tipo: 'erro', texto: err.detail || 'Erro ao abrir navegador com login automático.' });
        carregarMatriz();
        setTimeout(() => setLoginStatusMsg(null), 7000);
        return;
      }

      const data = await res.json().catch(() => ({}));
      if (data.modo === 'cloud_redirect' && data.portal_url) {
        try {
          if (data.utilizador && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(String(data.utilizador));
          }
        } catch {}
        window.open(data.portal_url, '_blank', 'noopener,noreferrer');
        setLoginStatusMsg({
          tipo: 'sucesso',
          texto: `Portal de Recibos Verdes aberto num novo separador para ${data.utilizador || nif} (NIF copiado). Nota: o login automático com Ponte SMS 2FA executa-se ao extrair (▶).`,
        });
        setTimeout(() => setLoginStatusMsg(null), 6000);
        return;
      }

      setLoginStatusMsg({ tipo: 'sucesso', texto: `Sessão de Recibos Verdes iniciada no navegador para NIF ${nif}!` });
      setTimeout(() => setLoginStatusMsg(null), 5000);
      setTimeout(() => carregarMatriz(), 6500);
      setTimeout(() => carregarMatriz(), 12000);
    } catch (e: any) {
      setLoginStatusMsg({ tipo: 'erro', texto: `Erro ao contactar API: ${e?.message || 'Falha de ligação'}` });
      setTimeout(() => setLoginStatusMsg(null), 5000);
    } finally {
      setTimeout(() => setLoginEmCurso(null), 2000);
    }
  };

  const limparDadosEntidade = async (nif: string) => {
    if (!confirm(`Eliminar ficheiro XML de Recibos Verdes e Rendas da entidade ${nif} (${ano})?`)) return;
    try {
      const res = await fetch('http://127.0.0.1:8015/api/recibos-verdes/limpar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nif, ano, tipo: tipoFluxo }),
      });
      if (res.ok) {
        carregarMatriz();
        if (vista === 'documentos') carregarDocumentos();
      }
    } catch {}
  };

  // 7. Construção das Linhas da Matriz com todas as Entidades + NIFs presentes em BdsRV
  const entidadesCombobox = useMemo(() => {
    const mapa = new Map<string, Entidade>();
    for (const e of entidades) {
      const n = (e.nif || '').trim();
      if (n) {
        mapa.set(n, { ...e, nomecli: resolverNomeEntidade(n, e.nomecli) });
      }
    }
    for (const nifXml of Object.keys(matrizEmpresas)) {
      if (!mapa.has(nifXml)) {
        mapa.set(nifXml, {
          id: nifXml,
          cod: '',
          nif: nifXml,
          nomecli: resolverNomeEntidade(nifXml, `Entidade ${nifXml}`),
          tem_credenciais_at: false,
        });
      }
    }
    return Array.from(mapa.values()).sort((a, b) => (a.nomecli || '').localeCompare(b.nomecli || ''));
  }, [entidades, matrizEmpresas, resolverNomeEntidade]);

  const contagensEstadoAtivo = useMemo(() => {
    let ativas = 0;
    let inativas = 0;
    for (const e of entidades) {
      if (e.ativo === false) inativas++;
      else ativas++;
    }
    return { ativas, inativas, todas: entidades.length };
  }, [entidades]);

  const toggleFiltroRapido = (
    chave: 'com_dados' | 'sem_dados' | 'incompletos' | 'com_erro' | 'sem_credenciais' | 'selecionadas' | 'com_2fa'
  ) => {
    setFiltrosRapidos(prev => {
      const next = new Set(prev);
      if (next.has(chave)) next.delete(chave);
      else next.add(chave);
      return next;
    });
  };

  const limparTodosFiltrosMatriz = () => {
    setFiltroAtivo('ativas');
    setFiltrosRapidos(new Set());
    setNifMatrizFiltro('');
    setPesquisaMatriz('');
  };

  const alterarEstadoAtivoEntidadesRv = async (
    alvoEntidades: Array<{ nif: string; pb_id?: string }>,
    novoAtivo: boolean,
    isUndo = false
  ) => {
    if (isReadOnlyUser || alterandoEstadoAtivo || alvoEntidades.length === 0) return;
    const items = alvoEntidades
      .map(e => ({
        nif: (e.nif || '').trim(),
        pb_id: e.pb_id,
      }))
      .filter(x => x.nif.length === 9);
    if (items.length === 0) return;

    const nifsSet = new Set(items.map(x => x.nif));
    setAlterandoEstadoAtivo(true);
    setEntidades(prev =>
      prev.map(e => (nifsSet.has((e.nif || '').trim()) ? { ...e, ativo: novoAtivo } : e))
    );
    if (!novoAtivo) {
      setSelecionadas(prev => {
        const next = new Set(prev);
        for (const n of nifsSet) next.delete(n);
        return next;
      });
    }

    try {
      const res = await persistirEstadoAtivoEntidadesLocal(items, novoAtivo);
      if (!res.ok) {
        setEntidades(prev =>
          prev.map(e => (nifsSet.has((e.nif || '').trim()) ? { ...e, ativo: !novoAtivo } : e))
        );
        setLoginStatusMsg({ tipo: 'erro', texto: res.mensagem });
        window.setTimeout(() => setLoginStatusMsg(null), 4000);
        return;
      }
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
      if (!isUndo) {
        setUndoToast({
          mensagem: res.mensagem,
          items,
          ativoAnterior: !novoAtivo,
        });
        undoTimerRef.current = window.setTimeout(() => {
          setUndoToast(null);
        }, 5500);
      } else {
        setUndoToast(null);
      }
    } finally {
      setAlterandoEstadoAtivo(false);
    }
  };

  const linhasMatriz = useMemo(() => {
    const mapaEnt = new Map<string, Entidade>();
    for (const e of entidades) {
      const n = (e.nif || '').trim();
      if (n) mapaEnt.set(n, { ...e, nomecli: resolverNomeEntidade(n, e.nomecli) });
    }
    for (const nifXml of Object.keys(matrizEmpresas)) {
      if (!mapaEnt.has(nifXml)) {
        mapaEnt.set(nifXml, {
          id: nifXml,
          cod: '',
          nif: nifXml,
          nomecli: resolverNomeEntidade(nifXml, `Entidade ${nifXml}`),
          ativo: true,
          tem_credenciais_at: false,
        });
      }
    }

    const lista = Array.from(mapaEnt.values()).filter(ent => {
      const isAtiva = ent.ativo !== false;
      if (filtroAtivo === 'ativas' && !isAtiva) return false;
      if (filtroAtivo === 'inativas' && isAtiva) return false;

      if (nifMatrizFiltro && ent.nif !== nifMatrizFiltro) return false;

      if (filtrosRapidos.size > 0) {
        const dadosEmp = matrizEmpresas[ent.nif];
        const totalDocs = dadosEmp?.total_docs_ano || 0;
        const job = jobsPorNif[ent.nif];
        const info2fa = entidades2fa[ent.nif];
        const temIncompleto = Boolean(dadosEmp?.tem_incompletos) || (dadosEmp?.meses_incompletos?.length || 0) > 0;
        const temErro =
          Boolean(senhasInvalidas[ent.nif]) ||
          job?.status === 'erro' ||
          info2fa?.estado === 'bloqueado_2fa';

        if (filtrosRapidos.has('com_dados') && totalDocs <= 0) return false;
        if (filtrosRapidos.has('sem_dados') && totalDocs > 0) return false;
        if (filtrosRapidos.has('incompletos') && !temIncompleto) return false;
        if (filtrosRapidos.has('com_erro') && !temErro) return false;
        if (filtrosRapidos.has('sem_credenciais') && ent.tem_credenciais_at !== false) return false;
        if (filtrosRapidos.has('selecionadas') && !selecionadas.has(ent.nif)) return false;
        if (filtrosRapidos.has('com_2fa') && info2fa?.estado !== 'sms_autorizado') return false;
      }

      if (pesquisaMatriz.trim()) {
        const info2fa = entidades2fa[ent.nif];
        const job = jobsPorNif[ent.nif];
        return matchesUniversalSearch(pesquisaMatriz, [
          ent.nif,
          ent.nomecli,
          ent.cod,
          ent.id,
          isAtiva ? 'ativa' : 'inativa',
          ent.subutilizador,
          senhasInvalidas[ent.nif] ? `senha invalida ${senhasInvalidas[ent.nif]}` : '',
          info2fa?.estado === 'sms_autorizado' ? 'sms 2fa ativo autorizado' : info2fa?.estado,
          info2fa?.detalhe,
          job?.mensagem,
          job?.status,
          formatarUltimaExecucao(ultimasExecucoesRv[ent.nif]?.ultima_execucao || matrizEmpresas[ent.nif]?.ultima_execucao || matrizEmpresas[ent.nif]?.ultima_atualizacao),
        ]);
      }
      return true;
    });

    const queueOrderMap = new Map<string, number>();
    pendingQueueRef.current.forEach((item, idx) => queueOrderMap.set(item.nif, idx));
    const temExecucaoOuLote =
      pendingNifs.size > 0 ||
      batchNifs.size > 0 ||
      Object.values(jobsPorNif).some(j => j.status === 'em_progresso');

    const getVisualRank = (nif: string): number => {
      const j = jobsPorNif[nif];
      if (j?.status === 'em_progresso') return 0;
      if (pendingNifs.has(nif)) return 1;
      if (batchNifs.has(nif) && j) return 2;
      return 3;
    };

    const getEstadoPriority = (nif: string): number => {
      const j = jobsPorNif[nif];
      if (j?.status === 'em_progresso') return 0;
      if (pendingNifs.has(nif)) return 1;
      if (entidades2fa[nif]?.estado === 'bloqueado_2fa') return 2;
      if (senhasInvalidas[nif]) return 3;
      if (j?.status === 'erro') return 4;
      if (j?.status === 'cancelado') return 5;
      if (j?.status === 'concluido') return 6;
      const emp = matrizEmpresas[nif];
      const execTs = ultimasExecucoesRv[nif]?.ultima_execucao || emp?.ultima_execucao || emp?.ultima_atualizacao;
      return execTs || (emp?.total_docs_ano || 0) > 0 ? 7 : 8;
    };

    lista.sort((a, b) => {
      if (temExecucaoOuLote) {
        const ra = getVisualRank(a.nif);
        const rb = getVisualRank(b.nif);
        if (ra !== rb) return ra - rb;
        if (ra === 1) {
          return (queueOrderMap.get(a.nif) ?? 999999) - (queueOrderMap.get(b.nif) ?? 999999);
        }
      }

      const da = matrizEmpresas[a.nif];
      const db = matrizEmpresas[b.nif];
      const mult = sortDirMatriz === 'asc' ? 1 : -1;

      if (sortColMatriz === 'nif') return a.nif.localeCompare(b.nif) * mult;
      if (sortColMatriz === 'nomecli') return (a.nomecli || '').localeCompare(b.nomecli || '') * mult;
      if (sortColMatriz === 'cod') return (a.cod || '').localeCompare(b.cod || '') * mult;
      if (sortColMatriz === 'estado') {
        const pa = getEstadoPriority(a.nif);
        const pb = getEstadoPriority(b.nif);
        if (pa !== pb) return (pa - pb) * mult;
        return (a.nomecli || '').localeCompare(b.nomecli || '') * mult;
      }
      if (sortColMatriz === 'total_rv_ano') return ((da?.total_rv_ano || 0) - (db?.total_rv_ano || 0)) * mult;
      if (sortColMatriz === 'total_rendas_ano') return ((da?.total_rendas_ano || 0) - (db?.total_rendas_ano || 0)) * mult;
      if (sortColMatriz === 'total_baixados_ano') return ((da?.total_baixados_ano || 0) - (db?.total_baixados_ano || 0)) * mult;
      if (sortColMatriz === 'total_base_ano') return ((da?.total_base_ano || 0) - (db?.total_base_ano || 0)) * mult;
      if (sortColMatriz === 'total_docs_ano') return ((da?.total_docs_ano || 0) - (db?.total_docs_ano || 0)) * mult;
      if (sortColMatriz === 'ultima_execucao') {
        const ka = chaveOrdenacaoExecucao(ultimasExecucoesRv[a.nif]?.ultima_execucao || da?.ultima_execucao || da?.ultima_atualizacao);
        const kb = chaveOrdenacaoExecucao(ultimasExecucoesRv[b.nif]?.ultima_execucao || db?.ultima_execucao || db?.ultima_atualizacao);
        return (ka - kb) * mult;
      }

      if (sortColMatriz.startsWith('mes_')) {
        const mNum = parseInt(sortColMatriz.replace('mes_', ''), 10);
        const va = da?.meses?.[mNum]?.docs || 0;
        const vb = db?.meses?.[mNum]?.docs || 0;
        return (va - vb) * mult;
      }
      return 0;
    });

    return lista;
  }, [entidades, filtroAtivo, filtrosRapidos, selecionadas, matrizEmpresas, ultimasExecucoesRv, nifMatrizFiltro, pesquisaMatriz, entidades2fa, senhasInvalidas, jobsPorNif, pendingNifs, batchNifs, sortColMatriz, sortDirMatriz, resolverNomeEntidade]);

  const orderedMatrizNifs = useMemo(() => linhasMatriz.map(e => e.nif), [linhasMatriz]);
  const bulkSelectionRv = useTableBulkSelection({
    orderedIds: orderedMatrizNifs,
    selectedIds: selecionadas,
    setSelectedIds: setSelecionadas,
  });

  const entidadesRvSelecionadasAtivas = useMemo(
    () => entidades.filter(e => selecionadas.has((e.nif || '').trim()) && e.ativo !== false),
    [entidades, selecionadas]
  );

  const entidadesRvSelecionadasInativas = useMemo(
    () => entidades.filter(e => selecionadas.has((e.nif || '').trim()) && e.ativo === false),
    [entidades, selecionadas]
  );

  const resumoLote = useMemo(() => {
    const ativos = Object.values(jobsPorNif).filter(j => j.status === 'em_progresso').length;
    const naFila = pendingNifs.size;
    let concluidas = 0;
    let erros = 0;
    let canceladas = 0;
    for (const nif of batchNifs) {
      if (pendingNifs.has(nif)) continue;
      const st = jobsPorNif[nif]?.status;
      if (st === 'concluido') concluidas++;
      else if (st === 'erro') erros++;
      else if (st === 'cancelado') canceladas++;
    }
    const total = Math.max(batchNifs.size, ativos + naFila + concluidas + erros + canceladas);
    const terminadas = concluidas + erros + canceladas;
    const pctGlobal = total > 0 ? Math.min(100, Math.round((terminadas / total) * 100)) : 0;
    return { total, ativos, naFila, concluidas, erros, canceladas, terminadas, pctGlobal };
  }, [batchNifs, jobsPorNif, pendingNifs]);

  // Totais Globais da Matriz
  const totaisGlobaisMatriz = useMemo(() => {
    let totalDocs = 0;
    let totalRv = 0;
    let totalRendas = 0;
    let totalPdfs = 0;
    let totalBase = 0;
    let totalIrs = 0;

    for (const emp of Object.values(matrizEmpresas)) {
      totalDocs += emp.total_docs_ano || 0;
      totalRv += emp.total_rv_ano || 0;
      totalRendas += emp.total_rendas_ano || 0;
      totalPdfs += emp.total_baixados_ano || 0;
      totalBase += emp.total_base_ano || 0;
      totalIrs += emp.total_irs_ano || 0;
    }
    return { totalDocs, totalRv, totalRendas, totalPdfs, totalBase, totalIrs };
  }, [matrizEmpresas]);

  const handleSortMatriz = (col: string) => {
    if (sortColMatriz === col) {
      setSortDirMatriz(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortColMatriz(col);
      setSortDirMatriz('desc');
    }
  };

  const renderSortIconMatriz = (col: string) => {
    if (sortColMatriz !== col) return <ArrowUpDown className="w-3 h-3 text-slate-400 dark:text-slate-500 ml-1 inline shrink-0" />;
    return sortDirMatriz === 'asc'
      ? <ArrowUp className="w-3 h-3 text-[#0284c7] dark:text-sky-400 ml-1 inline shrink-0" />
      : <ArrowDown className="w-3 h-3 text-[#0284c7] dark:text-sky-400 ml-1 inline shrink-0" />;
  };

  const handleSortDetalhe = (col: string) => {
    if (sortColDetalhe === col) {
      setSortDirDetalhe(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortColDetalhe(col);
      setSortDirDetalhe('desc');
    }
  };

  const renderSortIconDetalhe = (col: string) => {
    if (sortColDetalhe !== col) return <ArrowUpDown className="w-3 h-3 text-slate-400 dark:text-slate-500 ml-1 inline shrink-0" />;
    return sortDirDetalhe === 'asc'
      ? <ArrowUp className="w-3 h-3 text-[#0284c7] dark:text-sky-400 ml-1 inline shrink-0" />
      : <ArrowDown className="w-3 h-3 text-[#0284c7] dark:text-sky-400 ml-1 inline shrink-0" />;
  };

  const toggleSelecionarTodas = () => {
    const elegiveis =
      filtroAtivo === 'inativas' ? linhasMatriz : linhasMatriz.filter(e => e.ativo !== false);
    const allSelected = elegiveis.length > 0 && elegiveis.every(e => selecionadas.has(e.nif));
    if (allSelected) {
      setSelecionadas(new Set());
    } else {
      setSelecionadas(new Set(elegiveis.map(e => e.nif)));
    }
  };

  const toggleSelecionarNif = (nif: string) => {
    bulkSelectionRv.handleItemClick(nif);
  };

  const aplicarAnoTodo = () => {
    setFiltroTemporalAtivo('ano_todo');
    setMesDetalhe(0);
    setTrimestreDetalhe(null);
  };

  const aplicarMesAtual = () => {
    if (ano !== anoAtual) onAnoChange(anoAtual);
    setFiltroTemporalAtivo('mes');
    setMesDetalhe(mesAtual);
    setTrimestreDetalhe(null);
  };

  const aplicarMesEspecifico = (m: number) => {
    if (m === 0) {
      aplicarAnoTodo();
      return;
    }
    setFiltroTemporalAtivo('mes');
    setMesDetalhe(m);
    setTrimestreDetalhe(null);
  };

  const aplicarTrimestre = (t: number) => {
    setFiltroTemporalAtivo('trimestre');
    setTrimestreDetalhe(t);
    setMesDetalhe(0);
  };

  const abrirDrilldown = (nif: string, mes: number = 0, categoria: 'todos' | 'rv' | 'rendas' = 'todos') => {
    setNifDetalhe(nif);
    setTrimestreDetalhe(null);
    if (mes > 0) {
      setFiltroTemporalAtivo('mes');
      setMesDetalhe(mes);
    } else {
      setFiltroTemporalAtivo('ano_todo');
      setMesDetalhe(0);
    }
    setCategoriaDetalhe(categoria);
    setVista('documentos');
  };

  return (
    <div className="h-full flex flex-col space-y-3 min-h-0 select-none overflow-hidden">
      {/* 1. Cabeçalho Executivo evoGex.com */}
      <header className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div>
          <div className="flex items-center space-x-2">
            <span className="page-kicker text-slate-600 dark:text-slate-400 font-mono">
              MOTOR SCR-03 · PORTAL DAS FINANÇAS (SIRE & ARRENDAMENTO)
            </span>
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          </div>
          <h1 className="text-xl text-foreground font-display font-medium tracking-tight flex items-center flex-wrap gap-2 mt-0.5">
            <FileText className="w-5 h-5 text-[#0284c7] dark:text-sky-400 shrink-0" />
            <span>Recibos Verdes e Recibos de Renda</span>
            <span className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full text-xs font-mono font-bold bg-sky-50 dark:bg-[#102d40] text-[#0284c7] dark:text-sky-300 border border-[#0284c7] dark:border-sky-700 shadow-2xs">
              <Calendar className="w-3.5 h-3.5 text-[#0284c7] dark:text-sky-400" />
              Exercício {ano}
            </span>
          </h1>
        </div>

        {/* Alternadores de Vista, Assistente, Fluxo e Ano */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Sub-vista: Matriz vs Documentos */}
          <div className="flex items-center bg-white dark:bg-[#222733] p-1 rounded-md border border-[#d7e0ea] dark:border-[#313b4c]">
            <button
              type="button"
              onClick={() => setVista('matriz')}
              className={`px-2.5 py-1 rounded text-xs font-mono font-semibold flex items-center space-x-1.5 cursor-pointer transition ${
                vista === 'matriz'
                  ? 'bg-[#0284c7] text-white'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#293140]'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>Matriz Anual</span>
            </button>
            <button
              type="button"
              onClick={() => setVista('documentos')}
              className={`px-2.5 py-1 rounded text-xs font-mono font-semibold flex items-center space-x-1.5 cursor-pointer transition ${
                vista === 'documentos'
                  ? 'bg-[#0284c7] text-white'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#293140]'
              }`}
            >
              <ListFilter className="w-3.5 h-3.5" />
              <span>Documentos ({totaisGlobaisMatriz.totalDocs})</span>
            </button>
          </div>

          {vista === 'documentos' && (
            <>
              {/* Compras vs Vendas (na vista de Documentos) */}
              <div className="flex items-center bg-white dark:bg-[#222733] p-1 rounded-md border border-[#d7e0ea] dark:border-[#313b4c]">
                <button
                  type="button"
                  onClick={() => setTipoFluxo('compras')}
                  className={`px-2.5 py-1 rounded text-xs font-mono font-semibold flex items-center space-x-1.5 cursor-pointer transition ${
                    tipoFluxo === 'compras'
                      ? 'bg-[#0284c7] text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#293140]'
                  }`}
                >
                  <ShoppingCart className="w-3.5 h-3.5" />
                  <span>Compras (Adquirente)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTipoFluxo('vendas')}
                  className={`px-2.5 py-1 rounded text-xs font-mono font-semibold flex items-center space-x-1.5 cursor-pointer transition ${
                    tipoFluxo === 'vendas'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#293140]'
                  }`}
                >
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>Vendas (Prestador)</span>
                </button>
              </div>

              {/* Seletor de Exercício (< Ano >) na vista de Documentos */}
              <div className="flex items-center space-x-1 bg-sky-50 dark:bg-[#102d40] border border-[#0284c7] dark:border-sky-500 rounded-md px-2 py-1 shadow-2xs">
                <Calendar className="w-3.5 h-3.5 text-[#0284c7] dark:text-sky-400 shrink-0" />
                <button
                  type="button"
                  onClick={() => onAnoChange(ano - 1)}
                  className="p-0.5 hover:bg-sky-200 dark:hover:bg-[#153a52] rounded text-foreground transition-colors cursor-pointer"
                  title="Exercício Anterior"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="font-mono font-bold text-xs text-foreground dark:text-white px-1 min-w-[38px] text-center">
                  {ano}
                </span>
                <button
                  type="button"
                  onClick={() => onAnoChange(ano < anoAtual ? ano + 1 : ano)}
                  disabled={ano >= anoAtual}
                  className={`p-0.5 rounded transition-colors ${
                    ano >= anoAtual
                      ? 'opacity-25 cursor-not-allowed text-slate-400'
                      : 'hover:bg-sky-200 dark:hover:bg-[#153a52] text-foreground cursor-pointer'
                  }`}
                  title="Exercício Seguinte"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </>
          )}

          {/* Botão Destacado: Assistente Passo a Passo */}
          <button
            type="button"
            onClick={() => (assistenteAberto ? fecharAssistente() : abrirAssistente())}
            className={`px-3 py-1.5 rounded-md border font-mono text-xs font-bold flex items-center space-x-1.5 transition cursor-pointer shadow-xs ${
              assistenteAberto
                ? 'bg-sky-50 dark:bg-[#102d40] border-[#0284c7] text-[#0284c7] dark:text-sky-300'
                : 'bg-[#0284c7] hover:bg-[#0369a1] border-[#0284c7] text-white'
            }`}
            title="Abrir ou ocultar o Assistente Passo a Passo sincronizado com a interface"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{assistenteAberto ? 'Assistente Aberto' : 'Assistente Passo a Passo'}</span>
          </button>

          {/* Botão Atualizar */}
          <button
            type="button"
            onClick={() => {
              carregarMatriz();
              if (vista === 'documentos') carregarDocumentos();
            }}
            className="px-2.5 py-1.5 rounded-md bg-white dark:bg-[#222733] border border-[#d7e0ea] dark:border-[#313b4c] hover:bg-slate-100 dark:hover:bg-[#293140] text-xs font-mono font-semibold text-foreground flex items-center space-x-1.5 cursor-pointer"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${(carregandoMatriz || carregandoDetalhe) ? 'animate-spin text-[#0284c7]' : ''}`} />
            <span>Atualizar</span>
          </button>
        </div>
      </header>

      {/* Banner de estado de login */}
      {loginStatusMsg && (
        <div
          className={`px-3 py-2 rounded-md border text-xs font-mono flex items-center justify-between shrink-0 ${
            loginStatusMsg.tipo === 'erro'
              ? 'bg-rose-50 dark:bg-[#3b191f] border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200'
              : loginStatusMsg.tipo === 'sucesso'
              ? 'bg-emerald-50 dark:bg-[#102e26] border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-sky-50 dark:bg-[#102d40] border-sky-300 dark:border-sky-800 text-sky-800 dark:text-sky-200'
          }`}
        >
          <span>{loginStatusMsg.texto}</span>
          <button type="button" onClick={() => setLoginStatusMsg(null)} className="ml-2 hover:opacity-75 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPI Cards exibidos apenas na sub-vista Analítica de Documentos */}
      {vista === 'documentos' && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3 shrink-0">
          {/* Card 1: Recibos Verdes */}
          <div
            onClick={() => abrirDrilldown(nifDetalhe, mesDetalhe, 'rv')}
            className="relative evo-card-signature bg-white dark:bg-[#222733] rounded-md border border-[#d7e0ea] dark:border-[#313b4c] p-3 shadow-2xs flex items-center justify-between cursor-pointer hover:border-[#0284c7] transition before:content-[''] before:absolute before:left-0 before:top-2 before:h-5 before:w-0.5 before:bg-emerald-500 before:z-20"
          >
            <div className="min-w-0">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-300 block">
                Recibos Verdes (Fatura-Recibo)
              </span>
              <div className="flex items-baseline space-x-2 mt-0.5">
                <span className="text-lg font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {resumoExibido.total_rv.toLocaleString('pt-PT')}
                </span>
                <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300">documentos</span>
              </div>
            </div>
            <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-[#102e26] border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-700 dark:text-emerald-400 shrink-0">
              <FileText className="w-4 h-4" />
            </div>
          </div>

          {/* Card 2: Recibos de Renda */}
          <div
            onClick={() => abrirDrilldown(nifDetalhe, mesDetalhe, 'rendas')}
            className="relative evo-card-signature bg-white dark:bg-[#222733] rounded-md border border-[#d7e0ea] dark:border-[#313b4c] p-3 shadow-2xs flex items-center justify-between cursor-pointer hover:border-[#0284c7] transition before:content-[''] before:absolute before:left-0 before:top-2 before:h-5 before:w-0.5 before:bg-[#0284c7] before:z-20"
          >
            <div className="min-w-0">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-300 block">
                Recibos de Renda (RECIBO-RENDA)
              </span>
              <div className="flex items-baseline space-x-2 mt-0.5">
                <span className="text-lg font-mono font-bold text-[#0284c7] dark:text-sky-400 tabular-nums">
                  {resumoExibido.total_rendas.toLocaleString('pt-PT')}
                </span>
                <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300">recibos</span>
              </div>
            </div>
            <div className="w-9 h-9 rounded-lg bg-sky-50 dark:bg-[#102d40] border border-sky-200 dark:border-sky-800 flex items-center justify-center text-[#0284c7] dark:text-sky-400 shrink-0">
              <Home className="w-4 h-4" />
            </div>
          </div>

          {/* Card 3: PDFs Baixados */}
          <div className="relative evo-card-signature bg-white dark:bg-[#222733] rounded-md border border-[#d7e0ea] dark:border-[#313b4c] p-3 shadow-2xs flex items-center justify-between before:content-[''] before:absolute before:left-0 before:top-2 before:h-5 before:w-0.5 before:bg-amber-500 before:z-20">
            <div className="min-w-0">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-300 block">
                PDFs Oficiais Descarregados
              </span>
              <div className="flex items-baseline space-x-2 mt-0.5">
                <span className="text-lg font-mono font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                  {resumoExibido.total_pdfs_baixados.toLocaleString('pt-PT')}
                </span>
                <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300">ficheiros PDF</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => abrirNoExplorador(pastaPdfs)}
              title={`Abrir pasta de PDFs no Explorador do Windows: ${pastaPdfs}`}
              className="w-9 h-9 rounded-lg bg-amber-50 dark:bg-[#352811] border border-amber-200 dark:border-amber-800 flex items-center justify-center text-amber-700 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-[#3f3015] cursor-pointer shrink-0"
            >
              <FolderOpen className="w-4 h-4" />
            </button>
          </div>

          {/* Card 4: Volume Financeiro Base & Retenção IRS */}
          <div className="relative evo-card-signature bg-white dark:bg-[#222733] rounded-md border border-[#d7e0ea] dark:border-[#313b4c] p-3 shadow-2xs flex items-center justify-between before:content-[''] before:absolute before:left-0 before:top-2 before:h-5 before:w-0.5 before:bg-purple-500 before:z-20">
            <div className="min-w-0">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-300 block">
                Base Tributável ({ano})
              </span>
              <div className="flex items-baseline space-x-2 mt-0.5">
                <span className="text-lg font-mono font-bold text-foreground tabular-nums">
                  {formatarMoeda(resumoExibido.soma_base)} €
                </span>
                <span className="text-[10px] font-mono text-slate-600 dark:text-slate-300">
                  IRS: {formatarMoeda(resumoExibido.soma_irs)} €
                </span>
              </div>
            </div>
            <div className="w-9 h-9 rounded-lg bg-purple-50 dark:bg-[#1f2436] border border-purple-200 dark:border-purple-800 flex items-center justify-center text-purple-700 dark:text-purple-300 shrink-0">
              <FileCheck2 className="w-4 h-4" />
            </div>
          </div>
        </div>
      )}

      {/* 3. Conteúdo Principal: Vista de Matriz Anual Minimalista OU Vista de Documentos Detalhados */}
      {vista === 'matriz' ? (
        <div className="flex flex-col lg:flex-row gap-3 flex-1 min-h-0">
          {/* Área Principal: Barra Operacional Minimalista (4 Zonas) + Matriz Anual 12 Meses */}
          <div className="flex-1 flex flex-col gap-2.5 min-w-0 min-h-0">
            <div className="bg-white dark:bg-[#222733] rounded-md border border-[#d7e0ea] dark:border-[#313b4c] p-2.5 shadow-2xs flex flex-wrap items-center justify-between gap-2.5 shrink-0">
              {/* Zona 1: Destino dos Dados */}
              <div
                data-evo-guide-target="zona-1"
                onClick={() => assistenteAberto && setPassoAssistente(1)}
                className={`flex items-center space-x-2 px-2.5 py-1.5 rounded border text-xs font-mono transition ${
                  assistenteAberto && passoAssistente === 1
                    ? 'ring-2 ring-[#4f46e5] bg-[#eef2ff] dark:bg-[#1f2436] border-[#4f46e5] shadow-md'
                    : 'bg-slate-50 dark:bg-[#1b2029] border-slate-200 dark:border-[#313b4c]'
                }`}
              >
                {assistenteAberto && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold shrink-0 ${
                      passoAssistente === 1 ? 'bg-[#4f46e5] text-white' : 'bg-slate-200 dark:bg-[#293140] text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    ① Destino
                  </span>
                )}
                <span className="text-slate-600 dark:text-slate-300 font-semibold shrink-0 hidden sm:inline">Dados:</span>
                <span title={pastaV4 || pastaPdfs || caminhoDestinoLocal} className="text-foreground font-semibold break-all max-w-[240px]">
                  {pastaV4 || pastaPdfs || caminhoDestinoLocal}
                </span>
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    copiarEndereco(pastaV4 || pastaPdfs || caminhoDestinoLocal);
                  }}
                  title="Copiar endereço completo (📋)"
                  className="p-0.5 text-slate-600 dark:text-slate-300 hover:text-[#0284c7] cursor-pointer shrink-0"
                >
                  {copiadoCaminho === (pastaV4 || pastaPdfs || caminhoDestinoLocal) ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  data-evo-guide-target="btn-abrir-pasta"
                  onClick={e => {
                    e.stopPropagation();
                    abrirNoExplorador(pastaV4 || pastaPdfs || caminhoDestinoLocal);
                  }}
                  title="Abrir pasta no Explorador do Windows (📂)"
                  className="p-0.5 text-[#0284c7] dark:text-sky-400 hover:opacity-80 cursor-pointer shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Zona 2: Operação (Compras/Vendas) & Filtro de Empresa */}
              <div
                data-evo-guide-target="zona-2"
                onClick={() => assistenteAberto && setPassoAssistente(2)}
                className={`flex flex-wrap items-center gap-2 px-2 py-1 rounded border transition ${
                  assistenteAberto && passoAssistente === 2
                    ? 'ring-2 ring-[#4f46e5] bg-[#eef2ff] dark:bg-[#1f2436] border-[#4f46e5] shadow-md'
                    : 'bg-slate-50 dark:bg-[#1b2029] border-slate-200 dark:border-[#313b4c]'
                }`}
              >
                {assistenteAberto && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold shrink-0 ${
                      passoAssistente === 2 ? 'bg-[#4f46e5] text-white' : 'bg-slate-200 dark:bg-[#293140] text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    ② Empresas
                  </span>
                )}
                <div className="flex items-center space-x-1 bg-white dark:bg-[#222733] p-0.5 rounded border border-slate-200 dark:border-[#313b4c]">
                  <button
                    type="button"
                    data-evo-guide-target="op-compras"
                    onClick={() => setTipoFluxo('compras')}
                    className={`py-1 px-2.5 text-xs font-mono rounded font-semibold transition-all cursor-pointer flex items-center space-x-1.5 ${
                      tipoFluxo === 'compras'
                        ? 'bg-[#0284c7] text-white shadow-2xs'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#293140]'
                    }`}
                    title="Recibos de Compras (Adquirente)"
                  >
                    <ShoppingCart className="w-3.5 h-3.5" />
                    <span>Compras</span>
                  </button>
                  <button
                    type="button"
                    data-evo-guide-target="op-vendas"
                    onClick={() => setTipoFluxo('vendas')}
                    className={`py-1 px-2.5 text-xs font-mono rounded font-semibold transition-all cursor-pointer flex items-center space-x-1.5 ${
                      tipoFluxo === 'vendas'
                        ? 'bg-emerald-600 text-white shadow-2xs'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#293140]'
                    }`}
                    title="Recibos de Vendas (Prestador / Senhorio)"
                  >
                    <TrendingUp className="w-3.5 h-3.5" />
                    <span>Vendas</span>
                  </button>
                </div>

                <div data-evo-guide-target="empresa-selector" className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <TableSearchInput
                    value={pesquisaMatriz}
                    onChange={setPesquisaMatriz}
                    placeholder="Pesquisar NIF, empresa, ID ou estado..."
                    count={linhasMatriz.length}
                    total={entidadesCombobox.length}
                    className="w-full sm:w-56 md:w-64"
                    title="Pesquisa universal em NIF, nome, código/ID e estado da entidade"
                  />

                  <EmpresaSelectorCombobox
                    entidades={entidadesCombobox}
                    value={nifMatrizFiltro}
                    onChange={setNifMatrizFiltro}
                    modoPrivacidade={modoPrivacidade}
                    allLabel={`Todas (${entidadesCombobox.length})`}
                    placeholder="Pesquisar NIF, nome ou código..."
                    className="w-full sm:w-auto sm:min-w-[230px] max-w-full sm:max-w-[300px]"
                    dropdownClassName="w-80 md:w-[420px]"
                    align="left"
                    title="Pesquisar e selecionar empresa na Matriz"
                  />

                  <span className="text-[11px] font-mono text-slate-700 dark:text-slate-200 font-semibold px-1.5 py-0.5 rounded bg-white dark:bg-[#222733] border border-slate-200 dark:border-[#313b4c] shrink-0 tabular-nums">
                    {selecionadas.size}/{entidadesCombobox.length}
                  </span>
                </div>
              </div>

              {/* Zona 3: Período (Exercício) */}
              <div
                data-evo-guide-target="zona-3"
                onClick={() => assistenteAberto && setPassoAssistente(3)}
                className={`flex flex-wrap items-center gap-1.5 px-2 py-1 rounded border transition ${
                  assistenteAberto && passoAssistente === 3
                    ? 'ring-2 ring-[#4f46e5] bg-[#eef2ff] dark:bg-[#1f2436] border-[#4f46e5] shadow-md'
                    : 'bg-slate-50 dark:bg-[#1b2029] border-slate-200 dark:border-[#313b4c]'
                }`}
              >
                {assistenteAberto && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold shrink-0 ${
                      passoAssistente === 3 ? 'bg-[#4f46e5] text-white' : 'bg-slate-200 dark:bg-[#293140] text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    ③ Período
                  </span>
                )}
                <div data-evo-guide-target="ano-selector" className="flex items-center space-x-1 bg-white dark:bg-[#222733] border border-[#0284c7] dark:border-sky-600 rounded px-1.5 py-0.5">
                  <Calendar className="w-3.5 h-3.5 text-[#0284c7] dark:text-sky-400 shrink-0" />
                  <button
                    type="button"
                    onClick={() => onAnoChange(ano - 1)}
                    className="p-0.5 hover:bg-sky-100 dark:hover:bg-[#153a52] rounded text-foreground cursor-pointer"
                    title="Exercício Anterior"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-mono font-black text-sm text-foreground dark:text-white px-0.5 min-w-[38px] text-center">
                    {ano}
                  </span>
                  <button
                    type="button"
                    onClick={() => onAnoChange(ano < anoAtual ? ano + 1 : ano)}
                    disabled={ano >= anoAtual}
                    className={`p-0.5 rounded ${
                      ano >= anoAtual
                        ? 'opacity-20 cursor-not-allowed text-muted-foreground'
                        : 'hover:bg-sky-100 dark:hover:bg-[#153a52] text-foreground cursor-pointer'
                    }`}
                    title="Exercício Seguinte"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Zona 4: Opções Avançadas + Extrair Selecionadas */}
              <div
                data-evo-guide-target="zona-4"
                onClick={() => assistenteAberto && setPassoAssistente(4)}
                className={`relative flex items-center space-x-2 px-2 py-1 rounded border transition ${
                  assistenteAberto && passoAssistente === 4
                    ? 'ring-2 ring-[#4f46e5] bg-[#eef2ff] dark:bg-[#1f2436] border-[#4f46e5] shadow-md'
                    : 'bg-slate-50 dark:bg-[#1b2029] border-slate-200 dark:border-[#313b4c]'
                }`}
              >
                {assistenteAberto && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold shrink-0 ${
                      passoAssistente === 4 ? 'bg-[#4f46e5] text-white' : 'bg-slate-200 dark:bg-[#293140] text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    ④ Iniciar
                  </span>
                )}

                <div className="relative">
                  <button
                    type="button"
                    data-evo-guide-target="btn-opcoes"
                    onClick={e => {
                      e.stopPropagation();
                      setOpcoesPopoverAberto(v => !v);
                    }}
                    className="px-2 py-1.5 rounded bg-white dark:bg-[#222733] hover:bg-slate-100 dark:hover:bg-[#293140] border border-slate-300 dark:border-[#313b4c] text-[11px] font-mono font-semibold text-foreground flex items-center space-x-1 cursor-pointer"
                    title="Opções de extração, tipos de recibo e pastas locais"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#0284c7] dark:text-sky-400" />
                    <span className="hidden sm:inline">Opções</span>
                    <ChevronDown className={`w-3 h-3 transition-transform ${opcoesPopoverAberto ? 'rotate-180' : ''}`} />
                  </button>

                  {opcoesPopoverAberto && (
                    <div
                      onClick={e => e.stopPropagation()}
                      className="absolute right-0 top-full mt-2 w-80 sm:w-96 rounded-md bg-white dark:bg-[#222733] border border-[#d7e0ea] dark:border-[#313b4c] shadow-xl p-3 space-y-2.5 z-40 text-xs font-mono"
                    >
                      <div className="flex items-center justify-between border-b border-[#d7e0ea] dark:border-[#313b4c] pb-1.5">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-foreground">
                          Opções de Extração (SIRE & Rendas)
                        </span>
                        <button
                          type="button"
                          onClick={() => setOpcoesPopoverAberto(false)}
                          className="p-0.5 text-slate-500 hover:text-foreground cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        <label className="flex items-center space-x-2 cursor-pointer text-slate-800 dark:text-slate-200 font-medium">
                          <input
                            type="checkbox"
                            checked={incluirRv}
                            onChange={e => setIncluirRv(e.target.checked)}
                            className="rounded border-slate-400 text-[#0284c7] focus:ring-[#0284c7] cursor-pointer"
                          />
                          <span>Recibos Verdes (Fatura-Recibo)</span>
                        </label>

                        <label className="flex items-center space-x-2 cursor-pointer text-slate-800 dark:text-slate-200 font-medium">
                          <input
                            type="checkbox"
                            checked={incluirRendas}
                            onChange={e => setIncluirRendas(e.target.checked)}
                            className="rounded border-slate-400 text-[#0284c7] focus:ring-[#0284c7] cursor-pointer"
                          />
                          <span>Recibos de Renda (RECIBO-RENDA)</span>
                        </label>

                        <label className="flex items-center space-x-2 cursor-pointer px-2 py-1 rounded bg-amber-50 dark:bg-[#352811] border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-300 font-semibold">
                          <input
                            type="checkbox"
                            checked={baixarPdfs}
                            onChange={e => setBaixarPdfs(e.target.checked)}
                            className="rounded border-amber-500 text-amber-600 focus:ring-amber-500 cursor-pointer"
                          />
                          <span>Descarregar PDFs Oficiais</span>
                        </label>

                        <label className="flex items-center space-x-2 cursor-pointer text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={reimportarTudo}
                            onChange={e => setReimportarTudo(e.target.checked)}
                            className="rounded border-slate-400 text-[#0284c7] focus:ring-[#0284c7] cursor-pointer"
                          />
                          <span>Reimportar Tudo (ignorar cache)</span>
                        </label>

                        <label
                          className="flex items-center space-x-2 cursor-pointer px-2 py-1 rounded bg-emerald-50 dark:bg-[#102e26] border border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-300 font-semibold"
                          title="Mantém os ficheiros XML BdsRV sincronizados para o evoGex Apps (Excel)"
                        >
                          <input
                            type="checkbox"
                            checked={gerarXmlLegado}
                            onChange={e => toggleGerarXmlLegado(e.target.checked)}
                            className="rounded border-emerald-500 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                          />
                          <span>Alimentar Excel Apps (XML BdsRV)</span>
                        </label>
                      </div>

                      {/* Destino dos PDFs Oficiais (configurado exclusivamente no Gestor de Entidades) */}
                      <div className="pt-2 border-t border-[#d7e0ea] dark:border-[#313b4c] space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-bold uppercase text-slate-600 dark:text-slate-300">
                            Destino PDFs (Gestor de Entidades):
                          </span>
                          <a
                            href={gestorDestinosUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Configurar endereços e máscaras de Recibos Verdes e Rendas no Gestor de Entidades"
                            className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#0284c7] dark:text-sky-400 hover:underline shrink-0"
                          >
                            <span>Configurar no Gestor</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        </div>
                        <div className="flex items-center justify-between gap-1.5 bg-slate-100 dark:bg-[#293140] border border-slate-300 dark:border-[#313b4c] rounded px-2 py-1">
                          <span
                            title={`SafeDrive local: ${pastaPdfs}`}
                            className="text-[11px] text-slate-800 dark:text-slate-200 break-all flex-1"
                          >
                            {pastaPdfs || 'Definido no Gestor de Entidades'}
                          </span>
                          <button
                            type="button"
                            onClick={() => copiarEndereco(pastaPdfs)}
                            title="Copiar endereço da pasta de PDFs"
                            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-[#293140] text-slate-700 dark:text-slate-300 cursor-pointer shrink-0"
                          >
                            {copiadoCaminho === pastaPdfs ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => abrirNoExplorador(pastaPdfs)}
                            title="Abrir pasta de PDFs no Explorador do Windows"
                            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-[#293140] text-[#0284c7] dark:text-sky-400 cursor-pointer shrink-0"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {destinoGestor?.copias_externas && destinoGestor.copias_externas.length > 0 && (
                          <div className="space-y-1">
                            {destinoGestor.copias_externas.map((c) => (
                              <div
                                key={c.slot}
                                className="flex items-center justify-between gap-1.5 bg-sky-50 dark:bg-[#102d40] border border-sky-200 dark:border-sky-800 rounded px-2 py-1 text-[10.5px]"
                              >
                                <span className="font-bold text-[#0284c7] dark:text-sky-300 shrink-0">Cópia {c.slot}:</span>
                                <span className="break-all text-slate-800 dark:text-slate-200 flex-1" title={c.pasta_destino}>{c.pasta_destino}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {destinoGestor?.mascara && (
                          <div className="text-[10px] text-slate-600 dark:text-slate-400 break-all px-0.5">
                            <span className="font-semibold">Máscara:</span> {destinoGestor.mascara}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2 bg-emerald-50 dark:bg-[#102e26] border border-emerald-300 dark:border-emerald-700 rounded px-2 py-1 text-[10.5px]">
                          <span className="text-emerald-900 dark:text-emerald-200 font-semibold">
                            Validade SafeDrive: <span className="font-mono">{retencaoRv.label}</span>
                          </span>
                          <a
                            href={gestorDestinosUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#0284c7] dark:text-sky-300 hover:underline font-semibold shrink-0"
                          >
                            <span>Ajustar</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        </div>

                        {pastaBdsrv && (
                          <div className="flex items-center justify-between gap-1.5 bg-slate-100 dark:bg-[#293140] border border-slate-300 dark:border-[#313b4c] rounded px-2 py-1 text-[10.5px]">
                            <span className="font-bold text-slate-700 dark:text-slate-300 shrink-0">XML BdsRV:</span>
                            <span className="break-all text-slate-700 dark:text-slate-200 flex-1" title={pastaBdsrv}>{pastaBdsrv}</span>
                            <button
                              type="button"
                              onClick={() => copiarEndereco(pastaBdsrv)}
                              title="Copiar endereço BdsRV (📋)"
                              className="p-0.5 hover:text-[#0284c7] cursor-pointer shrink-0"
                            >
                              {copiadoCaminho === pastaBdsrv ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => abrirNoExplorador(pastaBdsrv)}
                              title="Abrir pasta BdsRV no Explorador do Windows (📂)"
                              className="p-0.5 text-[#0284c7] dark:text-sky-400 cursor-pointer shrink-0"
                            >
                              <FolderOpen className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {extraindoLote ? (
                  <button
                    type="button"
                    onClick={pararTodasExtracoes}
                    className="px-3 py-1.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-mono text-xs font-bold flex items-center space-x-1.5 cursor-pointer shadow-xs"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>Parar Extração</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-evo-guide-target="btn-iniciar"
                    onClick={iniciarExtracaoSelecionadas}
                    disabled={isReadOnlyUser || selecionadas.size === 0}
                    title={isReadOnlyUser ? 'Modo Só Leitura — extrações bloqueadas' : undefined}
                    className="px-3.5 py-1.5 rounded-md bg-[#0284c7] hover:bg-[#0369a1] disabled:opacity-50 disabled:cursor-not-allowed text-white font-mono text-xs font-bold flex items-center space-x-1.5 cursor-pointer shadow-xs transition"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Extrair Selecionadas ({selecionadas.size})</span>
                  </button>
                )}
              </div>
            </div>

            {(extraindoLote || resumoLote.total > 0) && (
              <div className="bg-white dark:bg-[#222733] rounded-md border border-[#d7e0ea] dark:border-[#313b4c] px-3 py-2 shadow-2xs flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                  <div className="flex items-center space-x-1.5 font-bold text-foreground">
                    {extraindoLote ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0284c7] dark:text-sky-400 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    )}
                    <span>{extraindoLote ? 'Extração em curso (máx. 4 simultâneas)' : 'Lote concluído'}</span>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-sky-50 dark:bg-[#102d40] border border-sky-300 dark:border-sky-800 text-[#0284c7] dark:text-sky-300 font-semibold tabular-nums">
                    A importar: {resumoLote.ativos}/{MAX_CONCURRENT_RV}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-[#293140] border border-slate-300 dark:border-[#313b4c] text-slate-700 dark:text-slate-200 font-semibold tabular-nums">
                    Na fila: {resumoLote.naFila}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-[#102e26] border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-semibold tabular-nums">
                    Concluídas: {resumoLote.concluidas}/{resumoLote.total}
                  </span>
                  {resumoLote.erros > 0 && (
                    <span className="px-2 py-0.5 rounded bg-rose-50 dark:bg-[#3b191f] border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold tabular-nums">
                      Erros: {resumoLote.erros}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 flex-1 min-w-[200px] max-w-md justify-end">
                  <div className="flex-1 bg-slate-200 dark:bg-slate-700/60 h-2 rounded-full overflow-hidden p-0.5 border border-slate-300/50 dark:border-slate-600/50">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#0284c7] via-sky-400 to-emerald-400 transition-all duration-300"
                      style={{ width: `${Math.max(resumoLote.pctGlobal, resumoLote.ativos > 0 ? 4 : 0)}%` }}
                    />
                  </div>
                  <span className="text-[11px] font-mono font-bold text-foreground tabular-nums w-9 text-right">
                    {resumoLote.pctGlobal}%
                  </span>
                  {!extraindoLote && (
                    <button
                      type="button"
                      onClick={limparEstadosLote}
                      className="px-2 py-1 rounded bg-slate-100 dark:bg-[#293140] hover:bg-slate-200 dark:hover:bg-[#293140] border border-slate-300 dark:border-[#313b4c] text-[10.5px] font-mono font-semibold text-foreground cursor-pointer shrink-0"
                    >
                      Limpar estados
                    </button>
                  )}
                </div>
              </div>
            )}

          {/* Barra de Multi-Filtros Combináveis, Estado Ativo/Inativo e Ações de Lote */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-[#d7e0ea] dark:border-[#313b4c] bg-white dark:bg-[#222733] shrink-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex items-center rounded border border-[#c2cfde] dark:border-[#313b4c] bg-[#eef2f6] dark:bg-[#15181f] p-0.5 text-[10.5px] font-mono">
                {(
                  [
                    { id: 'ativas', label: `Ativas (${contagensEstadoAtivo.ativas})` },
                    { id: 'inativas', label: `Inativas (${contagensEstadoAtivo.inativas})` },
                    { id: 'todas', label: `Todas (${contagensEstadoAtivo.todas})` },
                  ] as const
                ).map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFiltroAtivo(opt.id)}
                    className={`px-2 py-0.5 rounded font-semibold transition cursor-pointer ${
                      filtroAtivo === opt.id
                        ? 'bg-[#0284c7] text-white shadow-2xs'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-[#293140]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <span className="h-4 w-px bg-[#c2cfde] dark:bg-[#313b4c]" />

              {(
                [
                  { id: 'com_dados', label: 'Com Docs' },
                  { id: 'sem_dados', label: 'Sem Docs' },
                  { id: 'incompletos', label: 'Incompletos' },
                  { id: 'com_erro', label: 'Com Erro' },
                  { id: 'sem_credenciais', label: 'Sem Credenciais' },
                  { id: 'com_2fa', label: 'SMS 2FA' },
                  { id: 'selecionadas', label: 'Selecionadas' },
                ] as const
              ).map(pill => {
                const active = filtrosRapidos.has(pill.id);
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => toggleFiltroRapido(pill.id)}
                    title="Filtro combinável — clique para ativar ou combinar com outros"
                    className={`px-2 py-0.5 rounded border text-[10.5px] font-mono font-semibold transition cursor-pointer ${
                      active
                        ? 'bg-sky-50 dark:bg-[#102d40] border-[#0284c7] dark:border-sky-500 text-[#0369a1] dark:text-sky-200'
                        : 'bg-white dark:bg-[#1b2029] border-[#c2cfde] dark:border-[#313b4c] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#293140]'
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}

              {(filtroAtivo !== 'ativas' || filtrosRapidos.size > 0 || Boolean(nifMatrizFiltro) || Boolean(pesquisaMatriz.trim())) && (
                <button
                  type="button"
                  onClick={limparTodosFiltrosMatriz}
                  className="px-2 py-0.5 rounded border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-[#3b191f] text-rose-800 dark:text-rose-200 text-[10.5px] font-mono font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>Limpar filtros</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {undoToast && (
                <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded border border-emerald-400 dark:border-emerald-700 bg-emerald-50 dark:bg-[#102e26] text-emerald-900 dark:text-emerald-200 text-[10.5px] font-mono font-semibold">
                  <span>{undoToast.mensagem}</span>
                  <button
                    type="button"
                    onClick={() =>
                      void alterarEstadoAtivoEntidadesRv(undoToast.items, undoToast.ativoAnterior, true)
                    }
                    className="px-1.5 py-0.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer"
                  >
                    Desfazer
                  </button>
                </div>
              )}

              {!isReadOnlyUser && entidadesRvSelecionadasAtivas.length > 0 && (
                <button
                  type="button"
                  disabled={alterandoEstadoAtivo}
                  onClick={() => void alterarEstadoAtivoEntidadesRv(entidadesRvSelecionadasAtivas, false)}
                  className="px-2.5 py-0.5 rounded border border-slate-300 dark:border-[#313b4c] bg-slate-100 dark:bg-[#1b2029] hover:bg-rose-50 dark:hover:bg-[#3b191f] hover:border-rose-400 text-slate-800 dark:text-slate-200 hover:text-rose-800 dark:hover:text-rose-200 text-[10.5px] font-mono font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <PowerOff className="w-3 h-3" />
                  <span>Desativar ({entidadesRvSelecionadasAtivas.length})</span>
                </button>
              )}

              {!isReadOnlyUser && entidadesRvSelecionadasInativas.length > 0 && (
                <button
                  type="button"
                  disabled={alterandoEstadoAtivo}
                  onClick={() => void alterarEstadoAtivoEntidadesRv(entidadesRvSelecionadasInativas, true)}
                  className="px-2.5 py-0.5 rounded border border-emerald-500 dark:border-emerald-700 bg-emerald-50 dark:bg-[#102e26] hover:bg-emerald-100 dark:hover:bg-[#153d32] text-emerald-900 dark:text-emerald-200 text-[10.5px] font-mono font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <Power className="w-3 h-3" />
                  <span>Ativar ({entidadesRvSelecionadasInativas.length})</span>
                </button>
              )}
            </div>
          </div>

          {/* Grelha Matriz 12 Meses */}
          <div className="flex-1 min-h-0 bg-white dark:bg-[#222733] rounded-md border border-[#d7e0ea] dark:border-[#313b4c] shadow-2xs overflow-hidden flex flex-col">
            <div ref={tableScrollRef} className="flex-1 min-h-0 overflow-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-100 dark:bg-[#1c212c] border-b border-[#d7e0ea] dark:border-[#313b4c] z-20">
                  <tr className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    <th className="py-2 px-2.5 w-8 text-center">
                      <input
                        type="checkbox"
                        checked={
                          (filtroAtivo === 'inativas' ? linhasMatriz : linhasMatriz.filter(e => e.ativo !== false)).length > 0 &&
                          (filtroAtivo === 'inativas' ? linhasMatriz : linhasMatriz.filter(e => e.ativo !== false)).every(e => selecionadas.has(e.nif))
                        }
                        onChange={toggleSelecionarTodas}
                        className="rounded border-slate-400 cursor-pointer"
                      />
                    </th>
                    <th onClick={() => handleSortMatriz('nif')} className="py-2 px-2 cursor-pointer hover:text-[#0284c7] whitespace-nowrap">
                      NIF {renderSortIconMatriz('nif')}
                    </th>
                    <th onClick={() => handleSortMatriz('nomecli')} className="py-2 px-2 cursor-pointer hover:text-[#0284c7] min-w-[180px]">
                      Entidade {renderSortIconMatriz('nomecli')}
                    </th>
                    {MESES_NOMES.map((mNome, idx) => {
                      const mNum = idx + 1;
                      return (
                        <th
                          key={mNum}
                          onClick={() => handleSortMatriz(`mes_${mNum}`)}
                          className="py-2 px-1.5 text-center cursor-pointer hover:text-[#0284c7] whitespace-nowrap"
                        >
                          {mNome} {renderSortIconMatriz(`mes_${mNum}`)}
                        </th>
                      );
                    })}
                    <th onClick={() => handleSortMatriz('total_rv_ano')} className="py-2 px-2 text-right cursor-pointer hover:text-[#0284c7] whitespace-nowrap">
                      RV {renderSortIconMatriz('total_rv_ano')}
                    </th>
                    <th onClick={() => handleSortMatriz('total_rendas_ano')} className="py-2 px-2 text-right cursor-pointer hover:text-[#0284c7] whitespace-nowrap">
                      Rendas {renderSortIconMatriz('total_rendas_ano')}
                    </th>
                    <th
                      onClick={() => handleSortMatriz('total_baixados_ano')}
                      title="PDFs oficiais arquivados no SafeDrive"
                      className="py-2 px-2 text-right cursor-pointer hover:text-[#0284c7] whitespace-nowrap"
                    >
                      PDFs {renderSortIconMatriz('total_baixados_ano')}
                    </th>
                    <th onClick={() => handleSortMatriz('total_docs_ano')} className="py-2 px-2 text-right cursor-pointer hover:text-[#0284c7] whitespace-nowrap">
                      Total {renderSortIconMatriz('total_docs_ano')}
                    </th>
                    <th onClick={() => handleSortMatriz('total_base_ano')} className="py-2 px-2.5 text-right cursor-pointer hover:text-[#0284c7] whitespace-nowrap">
                      Base (€) {renderSortIconMatriz('total_base_ano')}
                    </th>
                    <th
                      onClick={() => handleSortMatriz('estado')}
                      title="Ordenar pelo Estado atual de extração"
                      className="py-2 px-2 text-right cursor-pointer hover:text-[#0284c7] whitespace-nowrap min-w-[200px]"
                    >
                      Estado {renderSortIconMatriz('estado')}
                    </th>
                    <th
                      onClick={() => handleSortMatriz('ultima_execucao')}
                      title="Ordenar pela Data/Hora da Última Execução"
                      className="py-2 px-2 text-center cursor-pointer hover:text-[#0284c7] whitespace-nowrap"
                    >
                      Última Execução {renderSortIconMatriz('ultima_execucao')}
                    </th>
                    <th className="py-2 px-2.5 text-center whitespace-nowrap">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#d7e0ea] dark:divide-[#313b4c] font-mono">
                  {linhasMatriz.map(ent => {
                    const dados = matrizEmpresas[ent.nif];
                    const job = jobsPorNif[ent.nif];
                    const naFila = pendingNifs.has(ent.nif);
                    const emProgresso = job?.status === 'em_progresso';
                    const senhaInvalida = Boolean(senhasInvalidas[ent.nif]);
                    const isSelected = selecionadas.has(ent.nif);
                    const isInativa = ent.ativo === false;

                    return (
                      <tr
                        key={ent.nif}
                        onClick={e => bulkSelectionRv.handleItemClick(ent.nif, e)}
                        onMouseEnter={() => bulkSelectionRv.handleDragEnter(ent.nif)}
                        className={`transition-colors cursor-pointer ${
                          emProgresso
                            ? 'bg-sky-50 dark:bg-[#102d40]'
                            : isSelected
                              ? 'bg-sky-50 dark:bg-[#19283a]'
                              : isInativa
                                ? 'bg-slate-50 dark:bg-[#1b1f28] opacity-80 hover:bg-slate-100 dark:hover:bg-[#293140]'
                                : 'hover:bg-slate-50 dark:hover:bg-[#293140]'
                        }`}
                      >
                        <td
                          className="py-1.5 px-2.5 text-center"
                          onMouseDown={e => bulkSelectionRv.handleDragStart(ent.nif, e)}
                          onClick={e => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => {}}
                            onClick={e => bulkSelectionRv.handleItemClick(ent.nif, e)}
                            className="rounded border-slate-400 cursor-pointer"
                          />
                        </td>
                        <td className="py-1.5 px-2 font-bold text-[#0284c7] dark:text-sky-400 whitespace-nowrap">
                          <div className="flex items-center space-x-1">
                            <span>{ofuscarNif(ent.nif)}</span>
                            {senhaInvalida && (
                              <span title="Senha recusada pela AT" className="text-rose-600 dark:text-rose-400">
                                <KeyRound className="w-3 h-3" />
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-1.5 px-2 min-w-[230px] max-w-[320px] align-top whitespace-normal">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`font-sans font-medium text-foreground break-words leading-snug ${isInativa ? 'line-through text-slate-500 dark:text-slate-400' : ''}`}
                              title={ofuscarNome(resolverNomeEntidade(ent.nif, ent.nomecli), ent.nif)}
                            >
                              {ofuscarNome(resolverNomeEntidade(ent.nif, ent.nomecli), ent.nif)}
                            </span>
                            {isInativa && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-200 dark:bg-[#1b2029] text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-[#313b4c] text-[9px] font-mono font-bold">
                                Inativa
                              </span>
                            )}
                          </div>
                          {entidades2fa[ent.nif]?.estado === 'bloqueado_2fa' && (
                            <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] font-mono">
                              <span
                                title={entidades2fa[ent.nif]?.detalhe || 'AT pediu código 2FA. Entidade protegida contra envio de SMS ao cliente.'}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 dark:bg-[#352811] text-amber-900 dark:text-amber-300 border border-amber-400 dark:border-amber-700 font-bold"
                              >
                                <Lock className="w-2.5 h-2.5 shrink-0" />
                                <span>2FA Bloqueado</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => handleAcao2fa(ent.nif, 'autorizar_sms')}
                                className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-[#102e26] border border-emerald-400 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300 font-semibold cursor-pointer"
                              >
                                Autorizar SMS
                              </button>
                              <button
                                type="button"
                                onClick={() => handleAcao2fa(ent.nif, 'limpar')}
                                className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#293140] border border-slate-300 dark:border-[#313b4c] text-slate-700 dark:text-slate-200 font-semibold cursor-pointer"
                              >
                                Reavaliar
                              </button>
                            </div>
                          )}
                          {entidades2fa[ent.nif]?.estado === 'sms_autorizado' && (
                            <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] font-mono">
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-[#102e26] text-emerald-800 dark:text-emerald-300 border border-emerald-400 dark:border-emerald-700 font-bold">
                                <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
                                <span>SMS 2FA Ativo</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => handleAcao2fa(ent.nif, 'bloquear')}
                                className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-[#352811] border border-amber-400 dark:border-amber-700 text-amber-900 dark:text-amber-300 font-semibold cursor-pointer"
                              >
                                Bloquear
                              </button>
                            </div>
                          )}
                        </td>

                        {/* 12 Meses */}
                        {MESES_NOMES.map((_, idx) => {
                          const mNum = idx + 1;
                          const mInfo = dados?.meses?.[mNum];
                          const docsMes = mInfo?.docs || 0;
                          const rvMes = mInfo?.rv || 0;
                          const rrMes = mInfo?.rendas || 0;

                          return (
                            <td key={mNum} className="py-1.5 px-1 text-center">
                              {docsMes > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => abrirDrilldown(ent.nif, mNum, 'todos')}
                                  title={`Mês ${mNum}: ${rvMes} Recibo(s) Verde(s) + ${rrMes} Recibo(s) de Renda · Base: ${formatarMoeda(mInfo?.base || 0)} € · Clique para ver documentos`}
                                  className="group/badge inline-flex items-center space-x-0.5 px-1.5 py-0.5 rounded text-[11px] font-bold tabular-nums cursor-pointer bg-emerald-50 dark:bg-[#102e26] text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-100 dark:hover:bg-[#153d32]"
                                >
                                  <span>{docsMes}</span>
                                  <ArrowUpRight className="w-2.5 h-2.5 opacity-60 group-hover/badge:opacity-100 shrink-0" />
                                </button>
                              ) : (
                                <span className="text-slate-300 dark:text-slate-700">·</span>
                              )}
                            </td>
                          );
                        })}

                        <td
                          onClick={() => dados?.total_rv_ano && abrirDrilldown(ent.nif, 0, 'rv')}
                          className="py-1.5 px-2 text-right font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums cursor-pointer hover:underline"
                        >
                          {dados?.total_rv_ano || 0}
                        </td>
                        <td
                          onClick={() => dados?.total_rendas_ano && abrirDrilldown(ent.nif, 0, 'rendas')}
                          className="py-1.5 px-2 text-right font-semibold text-[#0284c7] dark:text-sky-400 tabular-nums cursor-pointer hover:underline"
                          title={dados?.total_rendas_historico ? `Histórico total no XML: ${dados.total_rendas_historico} recibos de renda` : undefined}
                        >
                          {dados?.total_rendas_ano || 0}
                        </td>
                        <td
                          title="PDFs oficiais arquivados no SafeDrive"
                          className="py-1.5 px-2 text-right font-semibold text-amber-700 dark:text-amber-400 tabular-nums"
                        >
                          {dados?.total_baixados_ano || 0}
                        </td>
                        <td
                          onClick={() => dados?.total_docs_ano && abrirDrilldown(ent.nif, 0, 'todos')}
                          className="py-1.5 px-2 text-right font-bold text-foreground tabular-nums cursor-pointer hover:underline"
                        >
                          {dados?.total_docs_ano || 0}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-bold text-foreground tabular-nums whitespace-nowrap">
                          {dados?.total_base_ano ? `${formatarMoeda(dados.total_base_ano)} €` : '—'}
                        </td>
                        <td className="py-1.5 px-2 text-right min-w-[200px] lg:min-w-[240px] w-56 lg:w-64">
                          {emProgresso && job ? (
                            <div className="flex flex-col space-y-1 w-full max-w-[250px] ml-auto text-left">
                              <div className="flex items-start justify-between text-[10px] font-mono leading-tight gap-1">
                                <div className="flex items-start space-x-1.5 min-w-0 font-semibold flex-1">
                                  <Loader2 className="w-3 h-3 animate-spin shrink-0 text-[#0284c7] dark:text-sky-400 mt-0.5" />
                                  <span
                                    className="whitespace-normal break-words text-[10px] text-foreground dark:text-slate-200 leading-tight"
                                    title={`${job.mensagem || 'A processar...'} (${job.percentagem ?? 0}%)`}
                                  >
                                    {job.mensagem || 'A processar...'}
                                  </span>
                                </div>
                                <div className="flex items-center space-x-1 shrink-0 pt-0.5">
                                  <span className="text-[9.5px] font-mono tabular-nums text-[#0284c7] dark:text-sky-400 font-bold">
                                    {job.percentagem ?? 0}%
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handlePararJobIndividual(ent.nif, job.jobId)}
                                    className="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-[#3b191f] hover:bg-rose-100 dark:hover:bg-[#471e26] text-rose-600 dark:text-rose-400 border border-rose-300 dark:border-rose-800 text-[9px] font-bold uppercase flex items-center space-x-0.5 cursor-pointer shrink-0"
                                    title="Parar extração desta empresa"
                                  >
                                    <Square className="w-2 h-2 fill-current" />
                                    <span>Parar</span>
                                  </button>
                                </div>
                              </div>
                              <div className="w-full bg-slate-200 dark:bg-slate-700/60 h-2 rounded-full overflow-hidden p-0.5 border border-slate-300/40 dark:border-slate-600/40 shadow-inner">
                                <div
                                  className="h-full rounded-full bg-gradient-to-r from-[#0284c7] via-sky-400 to-sky-300 transition-all duration-300 shadow-xs"
                                  style={{ width: `${Math.min(100, Math.max(job.percentagem ?? 0, 4))}%` }}
                                />
                              </div>
                            </div>
                          ) : naFila ? (
                            <div className="flex items-center justify-end space-x-1.5">
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[9.5px] font-mono border bg-sky-50 dark:bg-[#102d40] text-[#0284c7] dark:text-sky-300 border-sky-300 dark:border-sky-800 font-semibold">
                                <Clock className="w-2.5 h-2.5 mr-1 shrink-0" />
                                <span>Na fila</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => handleRemoverDaFila(ent.nif)}
                                className="p-0.5 rounded bg-slate-100 dark:bg-[#293140] hover:bg-rose-50 dark:hover:bg-[#3b191f] text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 border border-slate-300 dark:border-[#313b4c] cursor-pointer shrink-0"
                                title="Remover esta empresa da fila"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </div>
                          ) : job?.status === 'concluido' ? (
                            <span
                              title={job.mensagem || 'Concluído'}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-50 dark:bg-[#102e26] text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700"
                            >
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                              <span>Sincronizado</span>
                            </span>
                          ) : job?.status === 'erro' ? (
                            <span
                              title={job.erro || job.mensagem || 'Erro na extração'}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-rose-50 dark:bg-[#3b191f] text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 cursor-help"
                            >
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>{job.badgeLabel || 'Erro'}</span>
                            </span>
                          ) : job?.status === 'cancelado' ? (
                            <span
                              title={job.mensagem || 'Interrompido'}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-slate-100 dark:bg-[#293140] text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-[#313b4c]"
                            >
                              <span>Interrompido</span>
                            </span>
                          ) : entidades2fa[ent.nif]?.estado === 'bloqueado_2fa' ? (
                            <span
                              title={entidades2fa[ent.nif]?.detalhe || '2FA Bloqueado'}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-50 dark:bg-[#352811] text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700"
                            >
                              <Lock className="w-2.5 h-2.5 shrink-0" />
                              <span>2FA Bloqueado</span>
                            </span>
                          ) : senhaInvalida ? (
                            <span
                              title={`Senha recusada pela AT (${senhasInvalidas[ent.nif]})`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-rose-50 dark:bg-[#3b191f] text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800"
                            >
                              <KeyRound className="w-2.5 h-2.5 shrink-0" />
                              <span>Senha Inválida</span>
                            </span>
                          ) : ultimasExecucoesRv[ent.nif]?.ultima_execucao || dados?.ultima_execucao || (dados?.total_docs_ano || 0) > 0 ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-emerald-50 dark:bg-[#102e26] text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700">
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                              <span>Sincronizado</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-mono bg-slate-100 dark:bg-[#293140] text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-[#313b4c]">
                              Pendente
                            </span>
                          )}
                        </td>
                        {(() => {
                          const execInfo = ultimasExecucoesRv[ent.nif];
                          const execTs = execInfo?.ultima_execucao || dados?.ultima_execucao || dados?.ultima_atualizacao;
                          const execModo = execInfo?.modo || dados?.ultimo_modo_execucao;
                          const textoCurto = formatarUltimaExecucao(execTs);
                          return (
                            <td
                              className="py-1.5 px-2 text-center font-mono text-[10.5px] text-slate-700 dark:text-slate-300 whitespace-nowrap tabular-nums"
                              title={formatarUltimaExecucaoCompleta(execTs, execModo)}
                            >
                              <div className="flex flex-col items-center leading-tight">
                                <span className={textoCurto === '—' ? 'text-slate-400 dark:text-slate-600' : ''}>
                                  {textoCurto}
                                </span>
                                {execModo === 'segundo_plano' && textoCurto !== '—' && (
                                  <span className="text-[8.5px] uppercase tracking-wider font-semibold text-[#0284c7] dark:text-sky-400">
                                    2.º Plano
                                  </span>
                                )}
                              </div>
                            </td>
                          );
                        })()}
                        <td className="py-1.5 px-2 text-center whitespace-nowrap" onClick={e => e.stopPropagation()}>
                          <div className="inline-grid grid-cols-5 gap-1 items-center justify-items-center w-[134px]">
                            <button
                              type="button"
                              onClick={() => iniciarExtracaoEntidade(ent)}
                              disabled={isInativa || isReadOnlyUser || ent.pode_executar_download === false}
                              title={
                                isInativa
                                  ? 'Entidade desativada — ative-a primeiro para extrair'
                                  : isReadOnlyUser
                                  ? 'Modo Só Leitura — extrações bloqueadas'
                                  : ent.pode_executar_download === false
                                  ? 'Empresa fora da sua carteira de execução'
                                  : 'Extrair Recibos Verdes e Rendas desta empresa'
                              }
                              className="w-6 h-6 inline-flex items-center justify-center rounded bg-[#0284c7] text-white hover:bg-[#0369a1] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                            >
                              <Play className="w-3 h-3 fill-current" />
                            </button>
                            <button
                              type="button"
                              onClick={() => abrirPortalBrowser(ent.nif, resolverNomeEntidade(ent.nif, ent.nomecli))}
                              disabled={loginEmCurso === ent.nif}
                              title="Abrir Portal das Finanças autenticado no navegador"
                              className="w-6 h-6 inline-flex items-center justify-center rounded bg-slate-100 dark:bg-[#293140] border border-slate-300 dark:border-[#313b4c] text-slate-700 dark:text-slate-200 hover:border-[#0284c7] disabled:opacity-50 cursor-pointer"
                            >
                              {loginEmCurso === ent.nif ? (
                                <Loader2 className="w-3 h-3 animate-spin text-[#0284c7]" />
                              ) : (
                                <Globe className="w-3 h-3" />
                              )}
                            </button>
                            {(dados?.total_docs_ano || 0) > 0 || (dados?.total_rendas_historico || 0) > 0 ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => abrirDrilldown(ent.nif, 0, 'todos')}
                                  title={`Ver documentos desta empresa (${ano})`}
                                  className="w-6 h-6 inline-flex items-center justify-center rounded bg-slate-100 dark:bg-[#293140] border border-slate-300 dark:border-[#313b4c] text-[#0284c7] dark:text-sky-400 cursor-pointer"
                                >
                                  <FolderOpen className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => limparDadosEntidade(ent.nif)}
                                  title={`Limpar dados de Recibos Verdes e Rendas desta entidade (${ano})`}
                                  className="w-6 h-6 inline-flex items-center justify-center rounded bg-rose-50 dark:bg-[#3b191f] border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </>
                            ) : (
                              <>
                                <span className="w-6 h-6 inline-block" aria-hidden="true" />
                                <span className="w-6 h-6 inline-block" aria-hidden="true" />
                              </>
                            )}
                            <button
                              type="button"
                              disabled={isReadOnlyUser || alterandoEstadoAtivo}
                              onClick={() => void alterarEstadoAtivoEntidadesRv([ent], isInativa)}
                              title={
                                isReadOnlyUser
                                  ? 'Modo Só Leitura'
                                  : isInativa
                                    ? `Reativar ${ent.nomecli || ent.nif}`
                                    : `Desativar ${ent.nomecli || ent.nif} rapidamente`
                              }
                              className={`w-6 h-6 inline-flex items-center justify-center rounded border disabled:opacity-40 cursor-pointer transition-colors ${
                                isInativa
                                  ? 'bg-emerald-50 dark:bg-[#102e26] border-emerald-400 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100'
                                  : 'bg-slate-100 dark:bg-[#293140] border-slate-300 dark:border-[#313b4c] text-slate-600 dark:text-slate-300 hover:bg-rose-50 dark:hover:bg-[#3b191f] hover:border-rose-400 hover:text-rose-700 dark:hover:text-rose-300'
                              }`}
                            >
                              {isInativa ? <Power className="w-3 h-3" /> : <PowerOff className="w-3 h-3" />}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          </div>

          {/* Assistente Passo a Passo Lateral Sincronizado */}
          <AssistenteImportacaoPanel
            aberto={assistenteAberto}
            onClose={fecharAssistente}
            moduloTitulo="Recibos Verdes e Rendas"
            apiOnline={apiOnlineLocal}
            caminhoDados={pastaV4 || pastaPdfs || caminhoDestinoLocal}
            onCaminhoDadosChange={novo => {
              setCaminhoDestinoLocal(novo);
              setPastaV4(novo);
            }}
            tipoOperacao={tipoFluxo}
            onTipoOperacaoChange={op => {
              if (op === 'compras' || op === 'vendas') setTipoFluxo(op);
            }}
            empresas={entidadesCombobox.map(e => ({
              id: e.nif,
              cod: e.cod,
              nif: e.nif,
              nome: e.nomecli,
            }))}
            selecionadasIds={selecionadas}
            onToggleEmpresa={toggleSelecionarNif}
            onSelecionarTodasEmpresas={() => setSelecionadas(new Set(entidadesCombobox.map(e => e.nif)))}
            onLimparEmpresas={() => setSelecionadas(new Set())}
            modoPrivacidade={modoPrivacidade}
            ano={ano}
            anoAtual={anoAtual}
            onAnoChange={onAnoChange}
            apenasAnoCompleto
            opcoesExtras={(
              <div className="space-y-1.5 text-[11px] font-mono">
                <label className="flex items-center space-x-2 cursor-pointer text-slate-800 dark:text-slate-200 font-medium">
                  <input
                    type="checkbox"
                    checked={incluirRv}
                    onChange={e => setIncluirRv(e.target.checked)}
                    className="rounded border-slate-400 text-[#0284c7] focus:ring-[#0284c7] cursor-pointer"
                  />
                  <span>Recibos Verdes (Fatura-Recibo)</span>
                </label>
                <label className="flex items-center space-x-2 cursor-pointer text-slate-800 dark:text-slate-200 font-medium">
                  <input
                    type="checkbox"
                    checked={incluirRendas}
                    onChange={e => setIncluirRendas(e.target.checked)}
                    className="rounded border-slate-400 text-[#0284c7] focus:ring-[#0284c7] cursor-pointer"
                  />
                  <span>Recibos de Renda (RECIBO-RENDA)</span>
                </label>
                <label className="flex items-center space-x-2 cursor-pointer px-2 py-1 rounded bg-amber-50 dark:bg-[#352811] border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-300 font-semibold">
                  <input
                    type="checkbox"
                    checked={baixarPdfs}
                    onChange={e => setBaixarPdfs(e.target.checked)}
                    className="rounded border-amber-500 text-amber-600 focus:ring-amber-500 cursor-pointer"
                  />
                  <span>Descarregar PDFs Oficiais</span>
                </label>
                <label className="flex items-center space-x-2 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={reimportarTudo}
                    onChange={e => setReimportarTudo(e.target.checked)}
                    className="rounded border-slate-400 text-[#0284c7] focus:ring-[#0284c7] cursor-pointer"
                  />
                  <span>Reimportar Tudo (ignorar cache)</span>
                </label>
                <label className="flex items-center space-x-2 cursor-pointer px-2 py-1 rounded bg-emerald-50 dark:bg-[#102e26] border border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-300 font-semibold">
                  <input
                    type="checkbox"
                    checked={gerarXmlLegado}
                    onChange={e => toggleGerarXmlLegado(e.target.checked)}
                    className="rounded border-emerald-500 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                  />
                  <span>Alimentar Excel Apps (XML BdsRV)</span>
                </label>
              </div>
            )}
            isSyncing={extraindoLote}
            labelBotaoIniciar="Iniciar Extração de Recibos"
            onIniciarImportacao={iniciarExtracaoSelecionadas}
            passoAtivo={passoAssistente}
            onPassoAtivoChange={setPassoAssistente}
          />
        </div>
      ) : (
        /* VISTA DE CONSULTA DETALHADA DE DOCUMENTOS (RECIBOS VERDES & RENDAS) */
        <>
          {/* Barra de Filtros e Seletores Temporais de Documentos */}
          <div className="bg-white dark:bg-[#222733] rounded-md border border-[#d7e0ea] dark:border-[#313b4c] p-2.5 shadow-2xs flex flex-col gap-2 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                {/* Filtro de Categoria: Todos vs Recibos Verdes vs Rendas */}
                <div className="flex items-center space-x-1 bg-slate-100 dark:bg-[#293140] p-1 rounded border border-slate-300 dark:border-[#313b4c] text-xs font-mono">
                  <button
                    type="button"
                    onClick={() => setCategoriaDetalhe('todos')}
                    className={`px-2.5 py-0.5 rounded font-semibold cursor-pointer ${
                      categoriaDetalhe === 'todos' ? 'bg-[#0284c7] text-white' : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Todos ({resumoExibido.total_documentos})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCategoriaDetalhe('rv')}
                    className={`px-2.5 py-0.5 rounded font-semibold cursor-pointer ${
                      categoriaDetalhe === 'rv' ? 'bg-emerald-600 text-white' : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Recibos Verdes ({resumoExibido.total_rv})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCategoriaDetalhe('rendas')}
                    className={`px-2.5 py-0.5 rounded font-semibold cursor-pointer ${
                      categoriaDetalhe === 'rendas' ? 'bg-[#0284c7] text-white' : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Recibos de Renda ({resumoExibido.total_rendas})
                  </button>
                </div>

                {/* Seletor de Entidade (Combobox com seleção prévia) */}
                <EmpresaSelectorCombobox
                  entidades={entidadesCombobox}
                  value={nifDetalhe}
                  onChange={setNifDetalhe}
                  modoPrivacidade={modoPrivacidade}
                  allLabel="Todas as Empresas"
                  placeholder="Pesquisar NIF, nome ou código..."
                  className="w-full sm:w-auto sm:min-w-[240px] max-w-full sm:max-w-[320px]"
                  dropdownClassName="w-80 md:w-[400px]"
                  align="left"
                  title="Selecionar Entidade"
                />

                {/* Situação */}
                <select
                  value={situacaoDetalhe}
                  onChange={e => setSituacaoDetalhe(e.target.value)}
                  className="text-xs font-mono bg-slate-100 dark:bg-[#293140] border border-slate-300 dark:border-[#313b4c] rounded px-2 py-1.5 text-foreground cursor-pointer"
                >
                  <option value="">Todas as Situações</option>
                  <option value="emitido">Emitido</option>
                  <option value="anulado">Anulado</option>
                </select>

                {/* Incluir Histórico de Rendas */}
                <label className="flex items-center space-x-1.5 text-xs font-mono text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!apenasAnoEmissao}
                    onChange={e => setApenasAnoEmissao(!e.target.checked)}
                    className="rounded border-slate-400 cursor-pointer"
                  />
                  <span>Histórico multi-ano de Rendas</span>
                </label>

                {/* Pesquisa livre destacada no detalhe */}
                <TableSearchInput
                  value={pesquisaDetalhe}
                  onChange={setPesquisaDetalhe}
                  placeholder="Pesquisar NIF, prestador, nº doc..."
                  count={documentosFiltrados.length}
                  total={resumoDetalhe.total_documentos}
                  className="w-full sm:w-auto sm:min-w-[220px] flex-1 max-w-full sm:max-w-[300px]"
                  title="Pesquisa destacada em recibos verdes e rendas"
                />
              </div>
            </div>

            {/* Barra Temporal Padronizada (Ano Todo / Mês Atual / T1..T4 / Jan..Dez / Datas Início-Fim) */}
            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200 dark:border-[#313b4c] text-[10.5px] font-mono">
              <div className="flex items-center space-x-1 bg-sky-50 dark:bg-[#102d40] border border-[#0284c7] dark:border-sky-700 rounded px-1.5 py-0.5 mr-1">
                <Calendar className="w-3.5 h-3.5 text-[#0284c7] dark:text-sky-400" />
                <button
                  type="button"
                  onClick={() => onAnoChange(ano - 1)}
                  className="p-0.5 hover:bg-sky-200 dark:hover:bg-[#153a52] rounded cursor-pointer"
                  title="Exercício Anterior"
                >
                  <ChevronLeft className="w-3 h-3" />
                </button>
                <span className="font-bold text-foreground px-0.5">{ano}</span>
                <button
                  type="button"
                  onClick={() => onAnoChange(ano < anoAtual ? ano + 1 : ano)}
                  disabled={ano >= anoAtual}
                  className={`p-0.5 rounded ${ano >= anoAtual ? 'opacity-25 cursor-not-allowed' : 'hover:bg-sky-200 dark:hover:bg-[#153a52] cursor-pointer'}`}
                  title="Exercício Seguinte"
                >
                  <ChevronRight className="w-3 h-3" />
                </button>
              </div>

              <button
                type="button"
                onClick={aplicarAnoTodo}
                className={`px-2 py-1 rounded border font-semibold cursor-pointer transition ${
                  filtroTemporalAtivo === 'ano_todo'
                    ? 'bg-[#0284c7] text-white border-[#0284c7]'
                    : 'bg-slate-100 dark:bg-[#293140] text-slate-700 dark:text-slate-300 border-slate-300 dark:border-[#313b4c] hover:border-[#0284c7]'
                }`}
              >
                Ano Todo
              </button>

              {ano === anoAtual && (
                <button
                  type="button"
                  onClick={aplicarMesAtual}
                  className={`px-2 py-1 rounded border font-semibold cursor-pointer transition ${
                    filtroTemporalAtivo === 'mes' && mesDetalhe === mesAtual
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-slate-100 dark:bg-[#293140] text-slate-700 dark:text-slate-300 border-slate-300 dark:border-[#313b4c] hover:border-[#0284c7]'
                  }`}
                >
                  Mês Atual
                </button>
              )}

              <div className="flex items-center space-x-0.5 border-l border-slate-300 dark:border-[#313b4c] pl-1.5">
                {[1, 2, 3, 4].map(t => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => aplicarTrimestre(t)}
                    className={`px-1.5 py-1 rounded border font-bold cursor-pointer transition ${
                      filtroTemporalAtivo === 'trimestre' && trimestreDetalhe === t
                        ? 'bg-[#0284c7] text-white border-[#0284c7]'
                        : 'bg-slate-100 dark:bg-[#293140] text-slate-700 dark:text-slate-300 border-slate-300 dark:border-[#313b4c] hover:border-[#0284c7]'
                    }`}
                    title={`${t}º Trimestre de ${ano}`}
                  >
                    T{t}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-0.5 border-l border-slate-300 dark:border-[#313b4c] pl-1.5">
                {MESES_NOMES.map((mNome, idx) => {
                  const mNum = idx + 1;
                  const ativo = filtroTemporalAtivo === 'mes' && mesDetalhe === mNum;
                  return (
                    <button
                      key={mNum}
                      type="button"
                      onClick={() => aplicarMesEspecifico(mNum)}
                      className={`px-1.5 py-1 rounded border font-semibold cursor-pointer transition ${
                        ativo
                          ? 'bg-[#0284c7] text-white border-[#0284c7]'
                          : 'bg-slate-100 dark:bg-[#293140] text-slate-700 dark:text-slate-300 border-slate-300 dark:border-[#313b4c] hover:border-[#0284c7]'
                      }`}
                    >
                      {mNome}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-1 sm:ml-auto sm:border-l border-slate-300 dark:border-[#313b4c] sm:pl-2">
                <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <input
                  type="date"
                  value={dataInicioDetalhe}
                  onChange={e => {
                    setDataInicioDetalhe(e.target.value);
                    setFiltroTemporalAtivo('manual');
                    setMesDetalhe(0);
                    setTrimestreDetalhe(null);
                  }}
                  className="text-[11px] font-mono bg-slate-100 dark:bg-[#293140] border border-slate-300 dark:border-[#313b4c] rounded px-1.5 py-0.5 text-foreground cursor-pointer"
                  title="Data Inicial"
                />
                <span className="text-slate-400">—</span>
                <input
                  type="date"
                  value={dataFimDetalhe}
                  onChange={e => {
                    setDataFimDetalhe(e.target.value);
                    setFiltroTemporalAtivo('manual');
                    setMesDetalhe(0);
                    setTrimestreDetalhe(null);
                  }}
                  className="text-[11px] font-mono bg-slate-100 dark:bg-[#293140] border border-slate-300 dark:border-[#313b4c] rounded px-1.5 py-0.5 text-foreground cursor-pointer"
                  title="Data Final"
                />
              </div>
            </div>
          </div>

          {/* Tabela Detalhada de Recibos Verdes e Rendas */}
          <div className="flex-1 min-h-0 bg-white dark:bg-[#222733] rounded-md border border-[#d7e0ea] dark:border-[#313b4c] shadow-2xs overflow-hidden flex flex-col">
            <div className="relative evo-card-signature flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-[#d7e0ea] dark:border-[#313b4c] bg-white dark:bg-[#222733] shrink-0 before:content-[''] before:absolute before:left-0 before:top-2 before:h-5 before:w-0.5 before:bg-[#0284c7] dark:before:bg-sky-400 before:z-20">
              <div className="flex items-center flex-wrap gap-2">
                <span className="text-xs font-mono font-bold uppercase tracking-wider text-foreground">
                  Documentos Registados
                </span>
                <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-[#293140] border border-slate-300 dark:border-[#313b4c] text-[10.5px] font-mono font-bold text-foreground tabular-nums">
                  {documentosFiltrados.length.toLocaleString('pt-PT')} linhas
                </span>
                {nifDetalhe ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-sky-50 dark:bg-[#102d40] border border-[#0284c7] dark:border-sky-600 text-[11px] font-mono text-[#0284c7] dark:text-sky-300 font-bold">
                    <span>{ofuscarNif(nifDetalhe)}</span>
                    <span>·</span>
                    <span className="font-sans truncate max-w-[260px]">
                      {ofuscarNome(resolverNomeEntidade(nifDetalhe), nifDetalhe)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setNifDetalhe('')}
                      title="Limpar filtro de empresa"
                      className="ml-1 hover:opacity-75 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ) : (
                  <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                    Todas as Empresas
                  </span>
                )}
              </div>
              <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                Base: <strong className="text-foreground">{formatarMoeda(resumoExibido.soma_base)} €</strong>
                <span className="mx-1.5">·</span>
                Líquido: <strong className="text-foreground">{formatarMoeda(resumoExibido.soma_liquido)} €</strong>
              </div>
            </div>
            <div className="flex-1 overflow-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-100 dark:bg-[#293140] border-b border-[#d7e0ea] dark:border-[#313b4c] z-20">
                  <tr className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    <th onClick={() => handleSortDetalhe('dta_emissao')} className="py-2 px-3 cursor-pointer hover:text-[#0284c7] whitespace-nowrap">
                      Data {renderSortIconDetalhe('dta_emissao')}
                    </th>
                    <th onClick={() => handleSortDetalhe('tipo_doc')} className="py-2 px-3 cursor-pointer hover:text-[#0284c7] whitespace-nowrap">
                      Tipo Documento {renderSortIconDetalhe('tipo_doc')}
                    </th>
                    <th onClick={() => handleSortDetalhe('n_documento')} className="py-2 px-3 cursor-pointer hover:text-[#0284c7] whitespace-nowrap">
                      Nº Doc / ATCUD {renderSortIconDetalhe('n_documento')}
                    </th>
                    <th onClick={() => handleSortDetalhe('nif_cliente')} className="py-2 px-3 cursor-pointer hover:text-[#0284c7]">
                      Empresa Nossa {renderSortIconDetalhe('nif_cliente')}
                    </th>
                    <th onClick={() => handleSortDetalhe('contraparte_nome')} className="py-2 px-3 cursor-pointer hover:text-[#0284c7]">
                      {tipoFluxo === 'compras' ? 'Contraparte (Prestador / Senhorio)' : 'Contraparte (Adquirente / Inquilino)'} {renderSortIconDetalhe('contraparte_nome')}
                    </th>
                    <th onClick={() => handleSortDetalhe('situacao')} className="py-2 px-2 text-center cursor-pointer hover:text-[#0284c7] whitespace-nowrap">
                      Situação {renderSortIconDetalhe('situacao')}
                    </th>
                    <th onClick={() => handleSortDetalhe('valor_base')} className="py-2 px-2.5 text-right cursor-pointer hover:text-[#0284c7] whitespace-nowrap">
                      Base (€) {renderSortIconDetalhe('valor_base')}
                    </th>
                    <th onClick={() => handleSortDetalhe('valor_iva')} className="py-2 px-2.5 text-right cursor-pointer hover:text-[#0284c7] whitespace-nowrap">
                      IVA (€) {renderSortIconDetalhe('valor_iva')}
                    </th>
                    <th onClick={() => handleSortDetalhe('valor_irs')} className="py-2 px-2.5 text-right cursor-pointer hover:text-[#0284c7] whitespace-nowrap">
                      Ret. IRS (€) {renderSortIconDetalhe('valor_irs')}
                    </th>
                    <th onClick={() => handleSortDetalhe('importancia_recebida')} className="py-2 px-2.5 text-right cursor-pointer hover:text-[#0284c7] whitespace-nowrap">
                      Líquido (€) {renderSortIconDetalhe('importancia_recebida')}
                    </th>
                    <th onClick={() => handleSortDetalhe('baixado')} className="py-2 px-3 text-center cursor-pointer hover:text-[#0284c7] whitespace-nowrap">
                      PDF {renderSortIconDetalhe('baixado')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#d7e0ea] dark:divide-[#313b4c] font-mono">
                  {documentosFiltrados.map((doc, idx) => {
                    const isRenda = doc.tipo_doc === 'RECIBO-RENDA';
                    const isAnulado = (doc.situacao || '').toLowerCase().includes('anulado');
                    const temPdf = doc.baixado === 'sim' && Boolean(doc.caminho_pdf);
                    const nomeClienteResolvido = resolverNomeEntidade(doc.nif_cliente, doc.nome_cliente);
                    const nomeContraparteResolvido = doc.contraparte_nome && doc.contraparte_nome.trim() && doc.contraparte_nome !== doc.contraparte_nif
                      ? resolverNomeEntidade(doc.contraparte_nif, doc.contraparte_nome)
                      : resolverNomeEntidade(doc.contraparte_nif, '—');

                    return (
                      <tr key={`${doc.id_documento}_${idx}`} className="hover:bg-slate-50 dark:hover:bg-[#111d2b] transition-colors">
                        <td className="py-2 px-3 whitespace-nowrap text-slate-700 dark:text-slate-300">
                          {doc.dta_emissao || `${doc.ano_efetivo}-${String(doc.mes_efetivo).padStart(2, '0')}`}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                              isRenda
                                ? 'bg-sky-50 dark:bg-[#102d40] text-[#0284c7] dark:text-sky-300 border-sky-300 dark:border-sky-700'
                                : 'bg-emerald-50 dark:bg-[#102e26] text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                            }`}
                          >
                            {doc.tipo_doc}
                          </span>
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap font-bold text-foreground" title={doc.descricao || doc.ativid_exercida}>
                          <div>{doc.n_documento}</div>
                          {doc.atcud && doc.atcud !== '0' && (
                            <div className="text-[10px] font-normal text-slate-500">{doc.atcud}</div>
                          )}
                        </td>
                        <td className="py-2 px-3 max-w-[230px]" title={`${doc.nif_cliente} · ${nomeClienteResolvido}`}>
                          <div className="font-bold text-[#0284c7] dark:text-sky-400 text-[11px]">{ofuscarNif(doc.nif_cliente)}</div>
                          <div className="text-slate-700 dark:text-slate-300 font-sans text-[11px] font-medium truncate">
                            {ofuscarNome(nomeClienteResolvido, doc.nif_cliente)}
                          </div>
                        </td>
                        <td className="py-2 px-3 max-w-[250px]" title={doc.descricao || `${doc.contraparte_nif} · ${nomeContraparteResolvido}`}>
                          <div className="font-bold text-foreground text-[11px]">{ofuscarNif(doc.contraparte_nif || '—')}</div>
                          <div className="text-slate-700 dark:text-slate-200 font-sans text-[11px] truncate">
                            {doc.contraparte_nif ? ofuscarNome(nomeContraparteResolvido, doc.contraparte_nif) : (doc.contraparte_nome || '—')}
                          </div>
                        </td>
                        <td className="py-2 px-2 text-center whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                              isAnulado
                                ? 'bg-rose-50 dark:bg-[#3b191f] text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-700'
                                : 'bg-emerald-50 dark:bg-[#102e26] text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                            }`}
                          >
                            {doc.situacao || 'Emitido'}
                          </span>
                        </td>
                        <td className="py-2 px-2.5 text-right font-semibold tabular-nums whitespace-nowrap">
                          {formatarMoeda(doc.valor_base)}
                        </td>
                        <td className="py-2 px-2.5 text-right text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                          {formatarMoeda(doc.valor_iva)}
                        </td>
                        <td className="py-2 px-2.5 text-right text-amber-700 dark:text-amber-400 font-semibold tabular-nums whitespace-nowrap">
                          {formatarMoeda(doc.valor_irs)}
                        </td>
                        <td className="py-2 px-2.5 text-right font-bold text-foreground tabular-nums whitespace-nowrap">
                          {formatarMoeda(doc.importancia_recebida)}
                        </td>
                        <td className="py-2 px-3 text-center whitespace-nowrap">
                          {temPdf ? (
                            <div className="flex items-center justify-center space-x-1">
                              <button
                                type="button"
                                onClick={() => abrirNoExplorador(doc.caminho_pdf)}
                                title={`Abrir PDF no Explorador do Windows: ${doc.caminho_pdf}`}
                                className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-[#352811] border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 text-[10px] font-bold flex items-center space-x-1 cursor-pointer hover:bg-amber-100"
                              >
                                <FolderOpen className="w-3 h-3" />
                                <span>PDF</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => copiarEndereco(doc.caminho_pdf)}
                                title={`Copiar caminho do PDF: ${doc.caminho_pdf}`}
                                className="p-1 rounded hover:bg-slate-200 dark:hover:bg-[#293140] text-slate-600 dark:text-slate-300 cursor-pointer"
                              >
                                {copiadoCaminho === doc.caminho_pdf ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                              </button>
                            </div>
                          ) : (
                            <span className="text-[10px] text-slate-400">Não baixado</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
