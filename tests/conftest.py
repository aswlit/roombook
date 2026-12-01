"""Общие настройки и фикстуры для тестов RoomBook.

Перед запуском:  1) запустите MySQL в XAMPP;  2) node server.js;  3) pytest
Адрес сервера и параметры БД можно поменять переменными окружения.
"""
import os
import uuid
import datetime

import pytest
import requests

BASE_URL = os.getenv("BASE_URL", "http://localhost:3000/api")
ADMIN_EMAIL = os.getenv("ADMIN_EMAIL", "admin@roombook.kz")
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "admin123")

DB = dict(
    host=os.getenv("DB_HOST", "localhost"),
    port=int(os.getenv("DB_PORT", "3306")),
    user=os.getenv("DB_USER", "root"),
    password=os.getenv("DB_PASSWORD", ""),
    database=os.getenv("DB_NAME", "roombook_db"),
)


def uid(prefix="t"):
    return f"{prefix}-{uuid.uuid4().hex[:8]}"


def future_date(days=30):
    return (datetime.date.today() + datetime.timedelta(days=days)).isoformat()


class Client:
    """Небольшая обёртка над requests с токеном авторизации."""

    def __init__(self, token=None):
        self.token = token

    def _h(self):
        h = {"Content-Type": "application/json"}
        if self.token:
            h["Authorization"] = f"Bearer {self.token}"
        return h

    def get(self, path, **kw):
        return requests.get(BASE_URL + path, headers=self._h(), timeout=10, **kw)

    def post(self, path, json=None, data=None):
        return requests.post(BASE_URL + path, headers=self._h(), json=json, data=data, timeout=10)

    def put(self, path, json=None):
        return requests.put(BASE_URL + path, headers=self._h(), json=json, timeout=10)

    def delete(self, path):
        return requests.delete(BASE_URL + path, headers=self._h(), timeout=10)


@pytest.fixture(scope="session", autouse=True)
def server_is_up():
    try:
        r = requests.get(BASE_URL + "/health", timeout=5)
    except requests.ConnectionError:
        pytest.exit("Сервер не запущен: выполните node server.js (и запустите MySQL)", returncode=2)
    assert r.status_code == 200


@pytest.fixture(scope="session")
def anon():
    return Client()


@pytest.fixture(scope="session")
def admin():
    r = requests.post(BASE_URL + "/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD}, timeout=10)
    assert r.status_code == 200, r.text
    return Client(r.json()["token"])


@pytest.fixture(scope="session")
def user_account():
    """Регистрирует обычного пользователя (роль user) один раз на всю сессию."""
    email = f"{uid('user')}@test.kz"
    password = "Test12345"
    r = requests.post(BASE_URL + "/auth/register",
                      json={"full_name": "Тестовый Пользователь", "email": email, "password": password}, timeout=10)
    assert r.status_code == 201, r.text
    body = r.json()
    return {"email": email, "password": password, "token": body["token"], "id": body["user"]["id"]}


@pytest.fixture(scope="session")
def user(user_account):
    return Client(user_account["token"])


@pytest.fixture
def room(admin):
    """Временная аудитория для теста, удаляется после него."""
    payload = {"name": uid("R"), "building": "Тестовый корпус", "floor": 1, "capacity": 20, "type": "lab", "equipment": "pytest"}
    r = admin.post("/rooms", json=payload)
    assert r.status_code == 201, r.text
    payload["id"] = r.json()["id"]
    yield payload
    admin.delete(f"/rooms/{payload['id']}")
