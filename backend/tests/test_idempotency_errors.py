from sqlalchemy.exc import IntegrityError
from app.services.idempotency import is_key_conflict

def test_only_request_key_unique_conflict_is_retryable():
    assert is_key_conflict(IntegrityError('insert',{},Exception('UNIQUE constraint failed: request_keys.user_id, request_keys.group_id, request_keys.action, request_keys.key')))
    assert not is_key_conflict(IntegrityError('insert',{},Exception('FOREIGN KEY constraint failed')))


def test_request_key_conflict_rolls_back_purchase_and_allows_retry(client, login, monkeypatch):
    import uuid
    from sqlalchemy.orm import Session
    from app.models import RequestKey
    from tests.test_photos import make_jpeg, recent, upload
    from tests.sample_regions import GPS_PAJANG, PAJANG
    login(client, 'keyconflict')
    group_id = client.post('/groups',json={'name':'검증'}).json()['group']['id']
    assert upload(client,group_id,make_jpeg(GPS_PAJANG,recent())).status_code == 201
    real_commit = Session.commit
    def conflict(db):
        if any(isinstance(row, RequestKey) for row in db.new):
            raise IntegrityError('insert',{},Exception('UNIQUE constraint failed: request_keys.user_id, request_keys.group_id, request_keys.action, request_keys.key'))
        real_commit(db)
    headers = {'Idempotency-Key':str(uuid.uuid4())}
    body = {'groupId':group_id,'regionCode':PAJANG}
    with monkeypatch.context() as patch:
        patch.setattr(Session,'commit',conflict)
        response = client.post('/game/buildings/purchase',headers=headers,json=body)
    assert response.status_code == 409
    assert response.json()['error']['code'] == 'REQUEST_IN_PROGRESS'
    assert client.get(f'/groups/{group_id}/wallet').json()['balance'] == 100
    assert client.post('/game/buildings/purchase',headers=headers,json=body).status_code == 201
