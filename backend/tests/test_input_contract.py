

def test_trim_precedes_length_validation(client, login):
    response = client.post('/auth/signup',json={'loginId':'trimtest','password':'password1234','nickname':'  '+'가'*30+'  '})
    assert response.status_code == 201, response.text
    login(client, 'grouptrim')
    response = client.post('/groups',json={'name':'  '+'나'*30+'  '})
    assert response.status_code == 201, response.text
    assert response.json()['group']['name'] == '나'*30
    assert client.post('/groups/join',json={'inviteCode':'    '}).status_code == 400
    assert client.post('/groups',json={'name':123}).status_code == 400


def test_framework_errors_use_contract_and_keep_allow_header(client):
    assert client.get('/missing-route').json()['error']['code'] == 'NOT_FOUND'
    response = client.get('/auth/signup')
    assert response.status_code == 405
    assert response.json()['error']['code'] == 'METHOD_NOT_ALLOWED'
    assert 'POST' in response.headers['allow']
