import pytest

@pytest.mark.parametrize("origin,status", [("http://testserver", 201), ("http://evil.example", 403), ("null", 403), ("http://testserver.evil.example", 403)])
def test_state_change_checks_origin(client, monkeypatch, origin, status):
    monkeypatch.delenv("APP_ORIGIN", raising=False)
    response = client.post('/auth/signup', headers={'Origin': origin}, json={'loginId':'origintest','password':'password1234','nickname':'검증'})
    assert response.status_code == status
    if status == 403:
        assert response.json()['error']['code'] == 'ORIGIN_NOT_ALLOWED'


def test_explicit_public_origin_and_cross_site_without_origin(client, monkeypatch):
    monkeypatch.setenv('APP_ORIGIN', 'https://example.com')
    assert client.post('/auth/login', headers={'Origin':'https://example.com:443'}, json={'loginId':'none','password':'bad'}).status_code == 401
    response = client.post('/auth/login', headers={'Sec-Fetch-Site':'cross-site'}, json={})
    assert response.status_code == 403
