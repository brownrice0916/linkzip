# LinkZip Firebase 백업·복구 운영 절차

대상 운영 프로젝트는 `profilelinks-d81ec`, 기본 Firestore 데이터베이스는
`(default)`, 운영 Storage 버킷은
`profilelinks-d81ec.firebasestorage.app`이다.

## 현재 준비 상태 (2026-08-05 운영 점검)

- Firestore 관리형 백업 일정: 매일, 35일 보존으로 생성 완료
- 백업 일정 ID: `c0fc7eff-a649-469c-aeb1-760b2cb3000d`
- 생성된 Firestore 관리형 백업: 아직 없음(첫 예약 실행 대기)
- Firestore PITR: 비활성화
- Firestore 데이터베이스 삭제 보호: 활성화 (`DELETE_PROTECTION_ENABLED`)
- 별도 백업 버킷: `profilelinks-d81ec-backups` (`US-EAST1`)
- 백업 버킷 보호: 공개 접근 차단, 균일 권한, 35일 보존, 35일 soft delete
- 최초 Storage 백업: `storage/2026-08-05`에 149개, 33,961,613바이트 복제·대조 완료
- Storage 정기 백업: `transferJobs/linkzip-storage-daily-backup`, 매일 03:00 KST
- 정기 백업 대상: `storage/current/`, 변경 파일만 덮어쓰고 대상의 고유 파일은 삭제하지 않음
- 정기 백업 최초 실행: 성공, 149개·33,961,613바이트 원본과 일치
- 현재 작업 환경의 gcloud CLI: 설치 및 운영 계정 인증 완료

관리형 일일 백업 일정은 준비됐지만 첫 예약 백업이 아직 실행되지 않아 Firestore의
복구 가능한 운영 백업은 없다. Storage 최초 스냅샷과 일일 증분 복제는 준비됐으며,
다음 단계는 Firestore 첫 자동 백업 확인과 분리된 환경에서의 실제 복구 훈련이다.

Firestore 삭제 보호는 2026-08-05에 활성화했다. 운영 데이터베이스를 의도적으로
삭제해야 하는 예외 상황에는 먼저 `--no-delete-protection`으로 보호를 해제해야
하므로, 해제와 삭제 모두 2인 승인 및 사고·변경 기록을 남긴다.

이 문서의 명령은 예시 변수를 실제 값으로 바꾸기 전에는 실행하지 않는다.
특히 `import`, 버킷 보존정책 잠금, Auth 가져오기는 운영 상태를 바꿀 수 있으므로
반드시 2인 승인과 복구 훈련 프로젝트 검증 후 실행한다.

## 목표와 주기

| 대상 | 백업 주기 | 보존 목표 | 복구 목표 |
| --- | --- | --- | --- |
| Firestore | 매일, 대규모 변경 직전 | 일 35일 + 월 12개월 | RPO 24시간, RTO 4시간 |
| Cloud Storage | 매일 증분 복제 | 35일 이상 + 객체 버전/soft delete | RPO 24시간, RTO 8시간 |
| Firebase Authentication | 매월, 인증 변경 직전 | 암호화본 12개월 | RPO 31일, RTO 4시간 |
| 설정·Rules·Functions | 변경 시 Git | 저장소 보존 정책에 따름 | 마지막 검증 배포본 |

분기마다 운영과 분리된 Firebase 프로젝트에서 복구 훈련을 수행한다. 주문·결제
데이터가 포함되므로 백업 버킷은 가능하면 별도 프로젝트에 두고, 운영 프로젝트가
침해되더라도 삭제할 수 없는 별도 서비스 계정과 관리자 체계를 사용한다.

## 현재 데이터 범위

- 핵심 Firestore: `users`, `usernames`, `publicProfiles`, `sales_orders`,
  `tossPaymentOrders`, `donations`, `platformFeeLedger`, `platformSettings`
- 사용자 콘텐츠: `guestbooks`, `guestbookReplies`, `anonymous_messages`,
  `collected_customer_data`, `analytics`
- 운영·보안: `paymentIncidents`, `paymentMonitoringAlerts`,
  `clientErrorReports`, `cspViolationReports`, OAuth/Instagram 관련 컬렉션
- Storage: 프로필 이미지와 판매·공유 파일을 포함한 운영 버킷 전체
- Auth: 이메일/소셜 계정, 공급자 연결 정보. OAuth 공급자 비밀키와 콘솔 설정은
  Auth 내보내기에 포함되지 않는다.
- 코드 설정: `firebase.json`, `.firebaserc`, `firestore.rules`, `storage.rules`,
  Functions 소스, 패키지 잠금 파일

컬렉션별 부분 백업이 아니라 Firestore 데이터베이스 전체를 내보낸다. 새 컬렉션이
추가되어도 자동으로 포함되게 하기 위함이다.

## 1. 최초 1회 준비

필요한 API와 결제(Blaze) 사용 여부를 확인한다. Firestore 관리형 내보내기는
Cloud Storage 사용료와 Firestore 읽기 비용이 발생할 수 있다.

```sh
export LINKZIP_GCP_PROJECT=profilelinks-d81ec
export LINKZIP_BACKUP_BUCKET=profilelinks-d81ec-backups
export LINKZIP_STORAGE_BUCKET=profilelinks-d81ec.firebasestorage.app
export LINKZIP_STORAGE_TRANSFER_JOB=transferJobs/linkzip-storage-daily-backup

npm run backup:check
npm run backup:check:cloud
```

첫 명령은 로컬 설정과 CLI 설치 여부만 검사한다. 두 번째 명령은 로그인된 계정으로
Firestore 데이터베이스·관리형 백업 일정·생성된 백업과 두 버킷을 **읽기 전용**
조회한다. Firestore 조회는 Firebase CLI를 사용하고, Storage 버킷 보호 설정과 정기
전송 작업·최근 실행 상태 조회는 gcloud CLI를 사용한다. 버킷 값을 출력할 때
`gs://` 접두사는 넣어도 되고 생략해도 된다.

Firebase CLI 인증이 만료됐다면 먼저 `firebase login --reauth`를 완료한 뒤 다시
실행한다. 관리형 일일 백업이 아직 없다면 비용과 권한을 승인받은 후 아래 명령으로
35일 보존 일정을 만들 수 있다. 이 명령은 운영 클라우드 상태를 변경하므로 점검
스크립트가 자동 실행하지 않는다.

```sh
firebase firestore:backups:schedules:create \
  --database='(default)' \
  --retention=35d \
  --recurrence=DAILY \
  --project=profilelinks-d81ec
```

관리형 백업은 빠른 Firestore 복구용이다. 별도 프로젝트의 백업 버킷으로 수행하는
정기 전체 내보내기도 함께 유지해 운영 프로젝트 계정 침해·삭제 위험을 분리한다.

백업 버킷 생성과 아래 보호 설정은 Cloud 관리자 승인을 받아 한 번만 수행한다.
버킷 위치는 Firestore 내보내기를 지원하도록 데이터베이스 위치와 호환되어야 한다.

- 균일한 버킷 수준 액세스(UBLA)
- 공개 액세스 방지
- 객체 버전 관리 또는 조직에서 승인한 soft delete 기간
- 최소 35일 보존정책과 수명주기 규칙
- 백업 서비스 계정만 쓰기, 복구 담당자는 평시 읽기만 허용
- 감사 로그와 실패 알림

보존정책은 잠그기 전에 실제 백업·삭제·복구 훈련을 완료한다. `--lock-retention-period`
실행 후에는 보존기간을 줄이거나 제거할 수 없고 프로젝트 삭제에도 영향을 주므로
이 문서에서 자동화하지 않는다.

## 2. 백업 실행

날짜별 접두사를 사용한다. 아래 예시는 `2026-08-03`을 사용하므로 실행일에 맞게
직접 바꾼다.

### Firestore

```sh
gcloud firestore export \
  gs://실제-백업-버킷명/firestore/2026-08-03 \
  --project=profilelinks-d81ec \
  --database='(default)'

gcloud storage ls \
  gs://실제-백업-버킷명/firestore/2026-08-03/
```

내보내기가 성공 상태로 끝나고, 접두사 아래 전체 메타데이터 파일이 있는지 확인한다.
다른 프로젝트의 버킷을 사용하면 Firestore 서비스 에이전트에 해당 버킷 쓰기 권한이
별도로 필요하다.

### Cloud Storage

운영 정기 백업은 Storage Transfer Service 작업
`transferJobs/linkzip-storage-daily-backup`이 매일 03:00 KST에 수행한다. 운영 버킷
전체를 `gs://profilelinks-d81ec-backups/storage/current/`로 복제하며, 내용이 다른
동일 이름 파일만 덮어쓴다. 원본에서 삭제된 파일은 백업 대상에서 자동 삭제하지
않고, 덮어쓴 이전 객체는 백업 버킷의 35일 soft delete로 보호한다.

정기 작업과 최근 실행 상태는 다음 명령으로 조회한다.

```sh
gcloud transfer jobs describe \
  transferJobs/linkzip-storage-daily-backup \
  --project=profilelinks-d81ec

gcloud transfer operations list \
  --job-names=transferJobs/linkzip-storage-daily-backup \
  --project=profilelinks-d81ec \
  --limit=3
```

아래 날짜별 `rsync`는 대규모 변경 직전 수동 스냅샷이 필요할 때 사용한다.

`rsync`는 삭제 옵션 없이 실행한다. 백업 대상에 날짜 접두사를 사용하므로 이전
스냅샷을 덮어쓰지 않는다.

```sh
gcloud storage rsync --recursive \
  gs://profilelinks-d81ec.firebasestorage.app \
  gs://실제-백업-버킷명/storage/2026-08-03

gcloud storage du --summarize \
  gs://실제-백업-버킷명/storage/2026-08-03
```

원본과 백업의 총 객체 수·바이트 수를 작업 기록에 남기고, 무작위 파일 10개 이상을
다운로드해 체크섬 또는 실제 열림을 확인한다.

### Firebase Authentication

평문 Auth 내보내기는 저장소 밖의 전용 임시 디렉터리에서 만들고 즉시 승인된
암호화 도구로 암호화한다. 이 저장소에는 `.backups/`와
`linkzip-auth-*.json`이 Git 제외 대상으로 등록되어 있지만, Git 제외는 암호화가
아니다.

```sh
mkdir -p .backups
firebase auth:export .backups/linkzip-auth-2026-08-03.json \
  --project profilelinks-d81ec \
  --format=json
```

암호화본 업로드와 복호화 시험이 끝나면 조직의 안전 삭제 절차에 따라 평문을
제거한다. 비밀번호 복구에는 Firebase Console의 Authentication 사용자 메뉴에서
확인하는 SCRYPT 해시 파라미터도 필요하다. 이 값은 민감정보이므로 Git이 아닌
Secret Manager/승인된 비밀 저장소에 별도 보관한다.

### 비밀키·외부 설정 목록

값이 아니라 **이름, 소유자, 복구 위치, 마지막 확인일**만 재해 복구 기록에 둔다.
현재 Functions가 사용하는 이름은 다음과 같다.

`TOSS_SECRET_KEY`, `TOSS_BILLING_ENCRYPTION_KEY`, `KAKAO_REST_API_KEY`, `KAKAO_CLIENT_SECRET`,
`NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET`, `RESEND_API_KEY`,
`META_WEBHOOK_VERIFY_TOKEN`, `META_APP_SECRET`, `META_INSTAGRAM_APP_ID`,
`META_INSTAGRAM_APP_SECRET`, `META_TOKEN_ENCRYPTION_KEY`

`TOSS_BILLING_ENCRYPTION_KEY`는 빌링키를 AES-256-GCM으로 암호화하는 별도 키이며,
32바이트 난수를 base64로 인코딩한 값이어야 한다. 운영 중 값을 임의로 교체하면 기존
정기결제 빌링키를 복호화할 수 없으므로 백업·복구 및 키 회전 절차에 반드시 포함한다.

Google/Kakao/Naver/Meta/Toss의 콘솔 앱 설정, 허용 도메인, 리디렉션 URI,
웹훅 등록도 별도 캡처 또는 내보내기로 관리한다.

## 3. 복구 절차

### 공통 사고 대응

1. 사고 번호, 담당자, 승인자, 목표 복구 시점을 기록한다.
2. 쓰기를 중지하거나 유지보수 모드로 전환한다.
3. 손상 상태도 증거 보존용으로 새 접두사에 내보낸다.
4. 백업 파일의 날짜·크기·완료 상태를 확인한다.
5. 분리된 훈련 프로젝트에서 먼저 복구하고 합격 기준을 통과한다.
6. 운영 복구는 2인 승인 후 수행하고 모든 명령과 결과를 기록한다.

### Firestore

```sh
gcloud firestore import \
  gs://실제-백업-버킷명/firestore/2026-08-03 \
  --project=복구-훈련-프로젝트 \
  --database='(default)'
```

Firestore 가져오기는 기존 문서와 병합되며 백업 이후 생성된 문서를 자동 삭제하지
않는다. 특정 시점의 완전한 롤백이 필요하면 삭제 대상 목록을 별도 산출·검토한다.
사고 중 광범위한 재귀 삭제는 실행하지 않는다.

### Storage

운영 버킷이 아닌 훈련 버킷에 먼저 복구한다.

```sh
gcloud storage rsync --recursive \
  gs://실제-백업-버킷명/storage/2026-08-03 \
  gs://복구-훈련-스토리지-버킷
```

복구 명령에 `--delete-unmatched-destination-objects` 같은 삭제 옵션을 넣지 않는다.
객체 수·바이트·악성파일 검사·판매 파일 다운로드 권한을 확인한 뒤 승인된 객체만
운영으로 되돌린다.

### Authentication

Auth 가져오기는 같은 UID의 사용자를 덮어쓸 수 있다. 반드시 훈련 프로젝트에서
먼저 시험하고, 내보낼 당시 저장한 정확한 SCRYPT 파라미터를 사용한다. 명령줄에
민감한 해시 키를 직접 남기지 말고 조직의 비밀 주입 절차를 따른다. 소셜 공급자
클라이언트 비밀키·리디렉션 URI는 Auth 파일에 포함되지 않으므로 별도로 복원한다.

## 4. 복구 합격 기준

- 이메일, Google, Kakao, Naver 로그인과 기존 UID 유지
- 소유자 프로필 읽기·저장 및 공개 프로필 렌더링
- 프로필 이미지와 판매/공유 파일 접근 권한
- 주문 조회, 결제 완료 주문의 디지털 다운로드
- 테스트 키 Toss 결제 확인·전체/부분 환불
- `sales_orders`, `tossPaymentOrders`, `platformFeeLedger` 금액 대사
- Firestore/Storage Rules 및 TTL 정책 확인
- 예약 만료·결제 모니터링 Functions 확인
- Hosting 리디렉션, 캐시, CSP, 사용자 도메인 확인

모든 항목을 통과하기 전에는 유지보수 모드를 해제하지 않는다.

## 5. 분기 복구 훈련 기록 양식

```text
훈련 일시:
사고/훈련 번호:
담당자 / 승인자:
운영 백업 시점:
훈련 프로젝트 / 버킷:
Firestore 문서 검증 결과:
Storage 객체 수 / 바이트 / 표본 검사:
Auth 사용자 수 / 로그인 결과:
주문·결제 대사 결과:
시작 시각 / 서비스 복구 시각 / 실제 RTO:
발견된 데이터 공백 / 실제 RPO:
실패 항목과 후속 조치 / 담당자 / 기한:
증적 링크:
```

## 공식 참고 문서

- [Firestore 데이터 내보내기·가져오기](https://firebase.google.com/docs/firestore/manage-data/export-import)
- [Firebase Auth 내보내기·가져오기](https://firebase.google.com/docs/cli/auth)
- [Cloud Storage 보존정책과 Bucket Lock](https://cloud.google.com/storage/docs/using-bucket-lock)
- [Cloud Storage 객체 버전 관리](https://cloud.google.com/storage/docs/object-versioning)
