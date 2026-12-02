# 재시작·장애 복구 검사

운영 환경에서 강제 종료 검사를 하지 않습니다. 공동 백업을 별도 프로젝트에 복원해 사용하거나
합성 계정·사진만 있는 전용 프로젝트에서 검사합니다. 명령의 프로젝트 이름을 먼저 확인합니다.

## 검사 순서

1. 계정·그룹·사진·방문·지갑·소유권을 만들고 공동 백업을 완료합니다.
2. `docker compose -p <검증프로젝트> restart` 후 준비 상태를 기다립니다.
3. 로그인·사진 파일·방문 수·잔액·거래·소유권을 다시 조회합니다. 파일과 DB 행 해시도 대조합니다.
4. Redis에서 `CONFIG GET save appendonly appendfsync`를 확인합니다.
   테스트 키를 쓴 뒤 `SAVE`가 `OK`인지 확인하고 Redis 재시작 후 같은 값인지 검사합니다.
5. 강제 종료 검사가 필요하면 **검증용 프로젝트의 DB·Redis만** `kill -s SIGKILL db redis`로
   종료한 뒤 `up -d --wait --wait-timeout 90`으로 재개합니다. 3·4번 대조를 반복합니다.
6. 테스트 키를 지우고 Redis `SAVE`를 실행합니다. 검증 결과·커밋·환경을 기록합니다.

재시작·재생성에는 `down --volumes`를 사용하지 않습니다. DB와 미디어·Redis는 각각
`db_data`, `media_data`, `redis_data` 명명 볼륨을 유지해야 합니다.

## 현재 Redis 보장 범위

`compose.yaml`은 `redis-server --save 60 1 --loglevel warning`을 사용합니다.
일반 종료 시 저장하며, 변경이 있으면 주기적으로 RDB 스냅샷을 만듭니다.
`appendonly=no`이므로 `appendfsync=everysec` 값만으로 AOF가 동작한다고 판단하지 않습니다.
강제 종료 시 마지막 성공한 스냅샷 이후 변경은 유실될 수 있습니다.

AOF를 도입할 때는 기존 Redis에서 `CONFIG SET appendonly yes` 후 초기 AOF 작성 완료를
확인하는 전환 절차가 필요합니다. 기존 RDB 볼륨에 시작 옵션만 바꿔 큐가 유지된다고 가정하지 않습니다.
영상 작업 복구는 Redis만으로 보장하지 않고 영상 기능의 DB 상태·외부 제공자 ID에 따른 복구 절차를
함께 검사합니다. 해당 기능은 현재 develop에 병합되지 않아 이번 검사의 범위에 포함하지 않았습니다.
