import sqlite3
from pathlib import Path
import sys
import types
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

try:
    import zeep  # type: ignore
except ImportError:
    _zeep_stub = types.ModuleType("zeep")
    _zeep_exc = types.ModuleType("zeep.exceptions")
    _zeep_transports = types.ModuleType("zeep.transports")

    class _FaultStub(Exception):
        pass

    class _StubObj:
        def __init__(self, *args, **kwargs):
            pass

    _zeep_exc.Fault = _FaultStub  # type: ignore[attr-defined]
    _zeep_transports.Transport = _StubObj  # type: ignore[attr-defined]
    _zeep_stub.exceptions = _zeep_exc  # type: ignore[attr-defined]
    _zeep_stub.transports = _zeep_transports  # type: ignore[attr-defined]
    _zeep_stub.Client = _StubObj  # type: ignore[attr-defined]
    _zeep_stub.Plugin = _StubObj  # type: ignore[attr-defined]
    _zeep_stub.Settings = _StubObj  # type: ignore[attr-defined]
    sys.modules["zeep"] = _zeep_stub
    sys.modules["zeep.exceptions"] = _zeep_exc
    sys.modules["zeep.transports"] = _zeep_transports

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import pb_client
import main


SAMPLE_ENTITIES = [
    {
        "id": "ent_open",
        "cod": "001",
        "nif": "500000001",
        "nif_cc": "500000001",
        "nomecli": "Empresa Aberta Demo Lda",
        "passfin": "segredo1",
        "password": "segredo1",
        "responsavel_user_id": "",
        "suplentes_json": [],
        "privada_admin": False,
        "admin_user_ids": ["u_admin"],
    },
    {
        "id": "ent_ana",
        "cod": "002",
        "nif": "500000002",
        "nif_cc": "500000002",
        "nomecli": "Carteira Ana Demo Lda",
        "passfin": "segredo2",
        "responsavel_user_id": "u_ana",
        "suplentes_json": ["u_bruno"],
        "privada_admin": False,
        "admin_user_ids": ["u_admin"],
    },
    {
        "id": "ent_bruno",
        "cod": "003",
        "nif": "500000003",
        "nif_cc": "500000003",
        "nomecli": "Carteira Bruno Demo Lda",
        "passfin": "segredo3",
        "responsavel_user_id": "u_bruno",
        "suplentes_json": [],
        "privada_admin": False,
        "admin_user_ids": ["u_admin"],
    },
    {
        "id": "ent_admin_only",
        "cod": "004",
        "nif": "500000004",
        "nif_cc": "500000004",
        "nomecli": "Sociedade Contabilidade Propria",
        "passfin": "segredo4",
        "responsavel_user_id": "u_admin",
        "suplentes_json": [],
        "privada_admin": False,
        "admin_user_ids": ["u_admin"],
    },
    {
        "id": "ent_privada",
        "cod": "005",
        "nif": "500000005",
        "nif_cc": "500000005",
        "nomecli": "Holding Privada Admin Lda",
        "passfin": "segredo5",
        "responsavel_user_id": "u_ana",
        "suplentes_json": [],
        "privada_admin": True,
        "admin_user_ids": ["u_admin"],
    },
]


def test_evaluate_entity_access_rules():
    admin_u = {"id": "u_admin", "role": "ADMIN", "exec_permission": "FULL_EXECUTION", "portfolio_visibility": "ALL_READ_OWN_EXEC", "admin_user_keys": ["u_admin"]}
    ana_dl = {"id": "u_ana", "role": "OPERADOR", "exec_permission": "DOWNLOAD_ONLY", "portfolio_visibility": "ALL_READ_OWN_EXEC", "admin_user_keys": ["u_admin"]}
    carla_ro = {"id": "u_carla", "role": "OPERADOR", "exec_permission": "READ_ONLY", "portfolio_visibility": "OWN_ONLY", "admin_user_keys": ["u_admin"]}
    carla_cover = {
        "id": "u_carla",
        "role": "OPERADOR",
        "exec_permission": "FULL_EXECUTION",
        "portfolio_visibility": "OWN_ONLY",
        "covered_user_keys": ["u_bruno"],
        "admin_user_keys": ["u_admin"],
    }

    # Admin sees everything and executes everything
    for ent in SAMPLE_ENTITIES:
        res = pb_client._evaluate_entity_access(ent, admin_u)
        assert res["visible"] and res["can_download"] and res["can_upload"]

    # Private / Admin-only entities are strictly hidden from operators
    assert pb_client._evaluate_entity_access(SAMPLE_ENTITIES[3], ana_dl)["visible"] is False
    assert pb_client._evaluate_entity_access(SAMPLE_ENTITIES[4], ana_dl)["visible"] is False

    # Open entity is accessible to operator according to exec_permission
    res_open = pb_client._evaluate_entity_access(SAMPLE_ENTITIES[0], ana_dl)
    assert res_open["visible"] is True
    assert res_open["can_download"] is True
    assert res_open["can_upload"] is False

    # Ana can view Bruno's entity (ALL_READ_OWN_EXEC) but cannot execute it
    res_bruno = pb_client._evaluate_entity_access(SAMPLE_ENTITIES[2], ana_dl)
    assert res_bruno["visible"] is True
    assert res_bruno["can_download"] is False
    assert res_bruno["can_upload"] is False

    # Carla OWN_ONLY sees open entity (unassigned) as read-only and hides Ana's entity
    assert pb_client._evaluate_entity_access(SAMPLE_ENTITIES[0], carla_ro)["visible"] is True
    assert pb_client._evaluate_entity_access(SAMPLE_ENTITIES[0], carla_ro)["can_download"] is False
    assert pb_client._evaluate_entity_access(SAMPLE_ENTITIES[1], carla_ro)["visible"] is False

    # Carla covering Bruno on vacation gains access to Bruno's entity
    res_cover = pb_client._evaluate_entity_access(SAMPLE_ENTITIES[2], carla_cover)
    assert res_cover["visible"] is True
    assert res_cover["can_download"] is True
    assert res_cover["can_upload"] is True


def test_evo06_endpoints_enforce_privacy_and_permissions():
    users_by_tok = {
        "gxtk.ana.sig": {
            "id": "u_ana",
            "username": "ana",
            "nome": "Ana",
            "role": "OPERADOR",
            "exec_permission": "DOWNLOAD_ONLY",
            "portfolio_visibility": "ALL_READ_OWN_EXEC",
            "admin_user_keys": ["u_admin"],
        },
        "gxtk.ro.sig": {
            "id": "u_carla",
            "username": "carla",
            "nome": "Carla",
            "role": "OPERADOR",
            "exec_permission": "READ_ONLY",
            "portfolio_visibility": "ALL_READ_OWN_EXEC",
            "admin_user_keys": ["u_admin"],
        },
    }

    def fake_verify(_request, tok):
        return users_by_tok.get(tok)

    client = TestClient(main.app)
    main.app.dependency_overrides[main.verificar_licenca_ativa] = lambda: {"ok": True, "ativo": True, "plan": "PRO", "role": "OPERADOR"}
    try:
        with patch.object(main, "_validar_token_cloud_cached", side_effect=fake_verify), \
             patch.object(pb_client, "carregar_entidades_gestor_evo12", return_value=SAMPLE_ENTITIES):

            # 1. /api/entidades filters out private and admin-only entities for Ana
            r_ent = client.get("/api/entidades", headers={"Authorization": "Bearer gxtk.ana.sig"})
            assert r_ent.status_code == 200
            ent_list = r_ent.json()["entidades"]
            nifs = {e["nif"] for e in ent_list}
            assert "500000001" in nifs
            assert "500000002" in nifs
            assert "500000003" in nifs
            assert "500000004" not in nifs
            assert "500000005" not in nifs

            by_nif = {e["nif"]: e for e in ent_list}
            assert by_nif["500000002"]["pode_executar_download"] is True
            assert by_nif["500000002"]["pode_executar_upload"] is False
            assert by_nif["500000003"]["pode_executar_download"] is False

            # 2. Private NIF is excluded from matrix and blocked (403) on query & extraction
            r_mat = client.get("/api/estatisticas/matriz-anual/2026", headers={"Authorization": "Bearer gxtk.ana.sig"})
            assert r_mat.status_code == 200
            mat_emps = r_mat.json().get("empresas") or {}
            assert "500000004" not in mat_emps
            assert "500000005" not in mat_emps

            r_cons = client.get("/api/faturas/consultar?nif=500000005&ano=2026&tipo=compras", headers={"Authorization": "Bearer gxtk.ana.sig"})
            assert r_cons.status_code == 403

            r_ext_priv = client.post(
                "/api/extracao/iniciar",
                headers={"Authorization": "Bearer gxtk.ana.sig"},
                json={"nif": "500000005", "data_inicio": "2026-01-01", "data_fim": "2026-01-31", "tipo": "compras"},
            )
            assert r_ext_priv.status_code == 403

            # 3. Outside-portfolio entity is blocked on execution for Ana
            r_ext_other = client.post(
                "/api/extracao/iniciar",
                headers={"Authorization": "Bearer gxtk.ana.sig"},
                json={"nif": "500000003", "data_inicio": "2026-01-01", "data_fim": "2026-01-31", "tipo": "compras"},
            )
            assert r_ext_other.status_code == 403

            # 4. READ_ONLY user cannot run download even on unassigned entity
            r_ext_ro = client.post(
                "/api/extracao/iniciar",
                headers={"Authorization": "Bearer gxtk.ro.sig"},
                json={"nif": "500000001", "data_inicio": "2026-01-01", "data_fim": "2026-01-31", "tipo": "compras"},
            )
            assert r_ext_ro.status_code == 403

            # 5. DOWNLOAD_ONLY user cannot submit pendentes (upload action)
            r_sub_dl = client.post(
                "/api/pendentes/submeter",
                headers={"Authorization": "Bearer gxtk.ana.sig"},
                json={"ano": 2026, "nifs": ["500000002"], "termo_aceite": True, "modo_ensaio_visivel": False},
            )
            assert r_sub_dl.status_code == 403
    finally:
        main.app.dependency_overrides.clear()
