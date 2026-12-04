# 릴리스 준비와 병합

첫 릴리스 준비 버전은 `0.1.0`입니다. 프론트엔드의 현재 버전과 맞추며, PR마다 버전을 올리지 않습니다. 이후 호환성·기능·수정 범위에 따라 `MAJOR.MINOR.PATCH`를 결정합니다.

## 이번 릴리스의 병합 흐름

```text
feature/docs/release-process → develop → release/0.1.0 → main
```

1. `develop`에서 `release/0.1.0`을 분기합니다.
2. 릴리스 안내 문서를 기능 브랜치의 PR로 `develop`에 반영합니다.
3. `develop → release/0.1.0` PR로 준비 내용을 반영하고 릴리스 범위를 고정합니다. 이후 새 기능은 다음 릴리스를 위해 `develop`에서 진행합니다.
4. 릴리스의 CI·검토가 끝나면 `release/0.1.0 → main` PR을 **Create a merge commit**으로 병합합니다.
5. 릴리스 브랜치에서 별도 수정한 내용은 `develop`에도 PR로 반영합니다. 이미 포함된 변경은 중복 반영하지 않습니다.

기존 `develop → main` 병합 기록은 유지합니다. 이번 문서 변경부터 릴리스 브랜치를 거치는 이력을 남깁니다.

## 배포 전 확인

- PR 최신 커밋의 CI, Quality, Compose smoke, API, Worker, E2E 실행 결과를 확인합니다.
- 비밀 값·개인 사진·로컬 백업은 릴리스에 포함하지 않습니다.
- DB 마이그레이션과 미디어 백업 여부를 확인합니다. 실제 배포 절차는 [배포 가이드](./DEPLOYMENT.md)를 따릅니다.
- `main` 병합은 실제 실행 환경의 자동 갱신을 의미하지 않습니다. 배포 커밋과 실행 환경을 따로 확인합니다.
- 버전 태그는 시연·배포할 버전을 최종 확정할 때 병합된 `main` 커밋에 붙입니다.

기본 분기·리뷰 규칙은 [RULES.md](../RULES.md), 작업 절차는 [Guide.md](../Guide.md)를 참고합니다.
