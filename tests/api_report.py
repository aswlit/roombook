"""Тапсырма №2 без Postman: выполняет запросы через Python requests и печатает
для каждого метод, адрес, HTTP-код, ответ сервера и вывод (OK / FAIL).

Запуск (сервер должен работать):   python tests/api_report.py
"""
import json
import os
import sys
import uuid

import requests

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")  # кириллица в консоли Windows

BASE = os.getenv("BASE_URL", "http://localhost:3000/api")
EMAIL = os.getenv("ADMIN_EMAIL", "admin@roombook.kz")
PASSWORD = os.getenv("ADMIN_PASSWORD", "admin123")

results = []


def call(no, title, method, path, expected, token=None, body=None, raw=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    r = requests.request(method, BASE + path, headers=headers,
                         json=body if raw is None else None, data=raw, timeout=10)
    text = r.text
    try:
        data = r.json()
        short = json.dumps(data, ensure_ascii=False)
    except ValueError:
        data, short = None, text
    if len(short) > 70:
        short = short[:67] + "..."
    ok = r.status_code in expected
    results.append(ok)
    print(f"\n[{no}] {title}")
    shown = dict(body, password="******") if isinstance(body, dict) and "password" in body else body
    print(f"    Запрос : {method} {path}" + (f"   body: {raw if raw is not None else json.dumps(shown, ensure_ascii=False)}" if (body is not None or raw is not None) else ""))
    print(f"    Код    : {r.status_code}   (ожидалось {' или '.join(map(str, expected))})")
    print(f"    Ответ  : {short}")
    print(f"    Вывод  : {'OK — сервер ответил правильно' if ok else 'FAIL — неожиданный ответ'}")
    return data


def main():
    try:
        requests.get(BASE + "/health", timeout=5)
    except requests.ConnectionError:
        print("Сервер не запущен. Запустите MySQL в XAMPP и выполните: node server.js")
        sys.exit(1)

    print("=" * 78)
    print("  REST API интеграционное тестирование — RoomBook  (" + BASE + ")")
    print("=" * 78)

    data = call(1, "Вход администратора (получение токена)", "POST", "/auth/login", [200],
                body={"email": EMAIL, "password": PASSWORD})
    token = (data or {}).get("token")
    if not token:
        print("\nНе удалось войти. Если было много неверных попыток — подождите 5 минут.")
        sys.exit(1)

    call(2, "GET — получение списка аудиторий", "GET", "/rooms", [200], token)

    name = "API-" + uuid.uuid4().hex[:5]
    room = {"name": name, "building": "Тест", "capacity": 20, "type": "lab"}
    data = call(3, "POST — добавление аудитории", "POST", "/rooms", [201, 200], token, body=room)
    rid = (data or {}).get("id", 0)

    call(4, "PUT — изменение аудитории", "PUT", f"/rooms/{rid}", [200], token, body=dict(room, capacity=30))
    call(5, "DELETE — удаление аудитории", "DELETE", f"/rooms/{rid}", [200, 204], token)
    call(6, "Ошибочный запрос — неверные данные", "POST", "/rooms", [400], token,
         body={"name": "", "capacity": -5, "type": "kitchen"})

    print("\n" + "-" * 78 + "\n  Дополнительные сложные проверки\n" + "-" * 78)
    call(7, "Пустые данные", "POST", "/rooms", [400], token, body={})
    call(8, "Неверный формат JSON", "POST", "/rooms", [400], token, raw='{"name":')
    call(9, "Несуществующий идентификатор пользователя", "DELETE", "/users/999999", [404], token)
    call(10, "Защищённый ресурс без авторизации", "GET", "/rooms", [401, 403])

    passed = sum(results)
    print("\n" + "=" * 78)
    print(f"  ИТОГО: {passed} из {len(results)} проверок прошли успешно")
    print("=" * 78)
    sys.exit(0 if passed == len(results) else 1)


if __name__ == "__main__":
    main()
