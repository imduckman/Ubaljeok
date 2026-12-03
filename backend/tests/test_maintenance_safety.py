from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import event, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.main import app
from app.models import Group, GroupMember, Property, Region, UserSession, Wallet
from app.scripts.cleanup_sessions import cleanup_expired_sessions
from app.services import storage
from tests.test_photos import make_jpeg, recent, upload
from tests.sample_regions import GPS_PAJANG


def db_session():
    generator = app.dependency_overrides[get_db]()
    return generator, next(generator)


def test_group_and_property_list_queries_are_bounded(client, login):
    login(client, 'querytest')
    groups = [client.post('/groups',json={'name':f'그룹{i}'}).json()['group'] for i in range(15)]
    generator, db = db_session()
    try:
        for i, group in enumerate(groups):
            region = Region(region_code=f'999990{i:04}', adm_cd=f'9999{i:04}', name=f'검증{i}', sigungu_name='수원시', data_version='test')
            db.add(region)
            db.flush()
            db.add(Property(region_id=region.id, owner_group_id=group['id'], level='building'))
        db.commit()
        engine = db.get_bind()
    finally:
        generator.close()
    queries = []
    def record(_conn, _cursor, statement, _params, _context, _many):
        if statement.lstrip().upper().startswith('SELECT'):
            queries.append(statement)
    event.listen(engine,'before_cursor_execute',record)
    try:
        response = client.get('/groups')
        assert response.status_code == 200 and len(response.json()['groups']) == 15
        assert len(queries) <= 7, len(queries)
        queries.clear()
        response = client.get('/game/properties',params={'groupId':groups[0]['id']})
        assert response.status_code == 200 and len(response.json()['properties']) == 15
        assert len(queries) <= 6, len(queries)
    finally:
        event.remove(engine,'before_cursor_execute',record)


def test_invite_code_unique_collision_retries_without_partial_group(client, login, monkeypatch):
    import app.api.groups as groups_api
    login(client,'collisiontest')
    codes = iter(['RACE01','RACE02'])
    monkeypatch.setattr(groups_api,'new_invite_code',lambda:next(codes))
    real_flush = Session.flush
    collided = False
    def flush(db, *args, **kwargs):
        nonlocal collided
        creating = any(isinstance(item,Group) for item in db.new)
        real_flush(db,*args,**kwargs)
        if creating and not collided:
            collided = True
            raise IntegrityError('insert',{},RuntimeError('UNIQUE constraint failed: groups.invite_code'))
    monkeypatch.setattr(Session,'flush',flush)
    response = client.post('/groups',json={'name':'경합 검증'})
    assert response.status_code == 201, response.text
    assert response.json()['group']['inviteCode'] == 'RACE02'
    generator, db = db_session()
    try:
        assert len(list(db.scalars(select(Group)))) == 1
        assert len(list(db.scalars(select(GroupMember)))) == 1
        assert len(list(db.scalars(select(Wallet)))) == 1
    finally:
        generator.close()


def test_expired_sessions_cleanup_preserves_active_session(client, login):
    login(client,'sessiontest')
    generator, db = db_session()
    now = datetime.now(UTC)
    try:
        current = db.scalar(select(UserSession))
        for i in range(5):
            db.add(UserSession(user_id=current.user_id,token_hash=f'expired{i}',expires_at=now-timedelta(days=1)))
        db.commit()
        assert cleanup_expired_sessions(db,batch_size=2,cutoff=now) == 5
        assert cleanup_expired_sessions(db,batch_size=2,cutoff=now) == 0
        assert len(list(db.scalars(select(UserSession)))) == 1
        current = db.scalar(select(UserSession))
        current.expires_at = now-timedelta(seconds=1)
        db.commit()
    finally:
        generator.close()
    assert client.get('/auth/me').status_code == 401


@pytest.mark.parametrize('folder', ['photos', 'videos'])
def test_group_symlink_cleanup_does_not_delete_external_target(client, login, tmp_path, folder):
    login(client,'linktest')
    group_id = client.post('/groups',json={'name':'링크 검증'}).json()['group']['id']
    assert upload(client,group_id,make_jpeg(GPS_PAJANG,recent())).status_code == 201
    directory = tmp_path/'media'/folder/str(group_id)
    if folder == 'videos':
        directory.mkdir(parents=True)
        (directory/'result.mp4').write_bytes(b'synthetic-video')
    outside = tmp_path/'outside'
    directory.rename(outside)
    directory.symlink_to(outside,target_is_directory=True)
    assert client.delete(f'/groups/{group_id}').status_code == 204
    assert not directory.is_symlink()
    assert len(list(outside.iterdir())) == 1


def test_remove_file_rejects_parent_escape_and_unlinks_only_file_link(tmp_path):
    media = tmp_path/'media'
    media.mkdir()
    outside = tmp_path/'outside.txt'
    outside.write_bytes(b'keep')
    with pytest.raises(ValueError):
        storage.remove_file(media,'../outside.txt')
    link = media/'photo.jpg'
    link.symlink_to(outside)
    storage.remove_file(media,'photo.jpg')
    assert not link.is_symlink() and outside.read_bytes() == b'keep'


def test_logout_cookie_removes_same_secure_cookie(client, login, monkeypatch):
    import dataclasses
    import httpx
    import app.api.auth as auth_api
    monkeypatch.setattr(auth_api,'settings',dataclasses.replace(auth_api.settings,cookie_secure=True))
    client.base_url = httpx.URL('https://testserver')
    login(client,'securetest')
    response = client.post('/auth/logout')
    assert response.status_code == 204
    cookie = response.headers['set-cookie']
    assert 'Secure' in cookie and 'HttpOnly' in cookie and 'SameSite=lax' in cookie
    assert client.get('/auth/me').status_code == 401
