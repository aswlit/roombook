"""Тапсырма №5. Қауіпсіздік тестілеуі."""
import os
import pathlib
import requests
import pytest
from conftest import BASE_URL, uid

pytestmark = pytest.mark.security

LOG_FILE = pathlib.Path(os.getenv("ACCESS_LOG", pathlib.Path(__file__).resolve().parents[1] / "logs" / "access.log"))


# ---------- 5 обязательных сценариев ----------

def test_1_empty_password_rejected(anon):
    r = anon.post("/auth/login", json={"email": "admin@roombook.kz", "password": ""})
    assert r.status_code == 400
    assert "token" not in r.json()
    r = anon.post("/auth/register", json={"full_name": "Пусто", "email": f"{uid()}@t.kz", "password": ""})
    assert r.status_code == 400


def test_2_wrong_login_not_authorized(anon):
    r = anon.post("/auth/login", json={"email": "admin@roombook.kz", "password": "wrong-pass-1"})
    assert r.status_code == 401
    assert r.json()["error"] == "login_bad" and "token" not in r.json()
    r = anon.post("/auth/login", json={"email": f"{uid()}@nobody.kz", "password": "whatever1"})
    assert r.status_code == 401
    assert r.json()["error"] == "login_bad"  # одно и то же сообщение -> нельзя узнать, есть ли такой email


def test_3_unauthorized_api_request(anon):
    for path in ["/rooms", "/bookings", "/stats", "/users", "/auth/me"]:
        assert anon.get(path).status_code == 401, path
    fake = requests.get(BASE_URL + "/rooms", headers={"Authorization": "Bearer " + "f" * 64}, timeout=10)
    assert fake.status_code == 401


def test_4_wrong_data_format_returns_400(user):
    r = user.post("/bookings", json={"room_id": 1, "purpose": "x", "booking_date": "01-12-2026",
                                     "start_time": "9am", "end_time": "25:00"})
    assert r.status_code == 400
    r = user.post("/bookings", data="not json at all")
    assert r.status_code == 400


def test_5_regular_user_cannot_do_admin_actions(user, admin, room):
    assert user.post("/rooms", json={"name": uid("H"), "building": "X", "capacity": 5, "type": "lab"}).status_code == 403
    assert user.put(f"/rooms/{room['id']}", json=dict(room, capacity=1)).status_code == 403
    assert user.delete(f"/rooms/{room['id']}").status_code == 403
    assert user.get("/users").status_code == 403
    assert user.put("/users/1/role", json={"role": "user"}).status_code == 403
    # аудитория не изменилась
    saved = next(x for x in admin.get("/rooms").json() if x["id"] == room["id"])
    assert saved["capacity"] == room["capacity"]


# ---------- Дополнительно ----------

@pytest.mark.parametrize("weak", ["123", "12345678", "password", "abc12"])
def test_weak_passwords_rejected(anon, weak):
    r = anon.post("/auth/register", json={"full_name": "Слабый", "email": f"{uid()}@t.kz", "password": weak})
    assert r.status_code == 400 and r.json()["error"] == "password_weak"


def test_user_cannot_cancel_foreign_booking(admin, user, room):
    from conftest import future_date
    r = admin.post("/bookings", json={"room_id": room["id"], "purpose": "Админ", "attendees": 3,
                                      "booking_date": future_date(50), "start_time": "12:00", "end_time": "13:00"})
    assert r.status_code == 201
    assert user.put(f"/bookings/{r.json()['id']}/cancel").status_code == 403


def test_error_messages_do_not_leak_internals(admin):
    responses = [
        admin.post("/rooms", data='{"broken"'),
        admin.get("/rooms/../../etc/passwd"),
        admin.post("/rooms", json={"name": "' OR 1=1 --", "building": "x", "capacity": "abc", "type": "lab"}),
    ]
    for r in responses:
        text = r.text.lower()
        for secret in ["sql", "stack", "at ", "node_modules", "password", "er_", "mysql"]:
            assert secret not in text, (r.status_code, r.text)


def test_sql_injection_in_login_does_not_work(anon):
    r = anon.post("/auth/login", json={"email": "admin@roombook.kz' OR '1'='1", "password": "' OR '1'='1"})
    assert r.status_code == 401


def test_xss_payload_is_stored_as_text(admin):
    payload = '<img src=x onerror=alert(1)>'
    r = admin.post("/rooms", json={"name": uid("X"), "building": "x", "capacity": 5, "type": "lab", "equipment": payload})
    assert r.status_code == 201
    rid = r.json()["id"]
    saved = next(x for x in admin.get("/rooms").json() if x["id"] == rid)
    assert saved["equipment"] == payload          # сервер хранит как есть, фронтенд экранирует при выводе (esc())
    admin.delete(f"/rooms/{rid}")


def test_brute_force_is_limited(anon):
    email = f"{uid('bf')}@t.kz"
    codes = [anon.post("/auth/login", json={"email": email, "password": f"guess{i}x"}).status_code for i in range(7)]
    assert codes[:5] == [401] * 5
    assert 429 in codes[5:]


def test_logout_invalidates_token(anon):
    email = f"{uid()}@t.kz"
    r = anon.post("/auth/register", json={"full_name": "Выход", "email": email, "password": "Logout123"})
    token = r.json()["token"]
    h = {"Authorization": "Bearer " + token}
    assert requests.get(BASE_URL + "/auth/me", headers=h, timeout=10).status_code == 200
    assert requests.post(BASE_URL + "/auth/logout", headers=h, timeout=10).status_code == 200
    assert requests.get(BASE_URL + "/auth/me", headers=h, timeout=10).status_code == 401


def test_security_headers_present(anon):
    r = anon.get("/health")
    assert r.headers.get("X-Content-Type-Options") == "nosniff"
    assert r.headers.get("X-Frame-Options") == "DENY"


@pytest.mark.skipif(not LOG_FILE.exists(), reason="лог-файл недоступен (сервер на другой машине)")
def test_passwords_not_written_to_logs(anon):
    secret = "SuperSecret" + uid("p")[-6:] + "9"
    anon.post("/auth/login", json={"email": f"{uid()}@t.kz", "password": secret})
    log = LOG_FILE.read_text(encoding="utf-8", errors="ignore")
    assert "/api/auth/login" in log
    assert secret not in log
