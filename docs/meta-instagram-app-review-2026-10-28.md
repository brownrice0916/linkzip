# Meta Instagram App Review 준비안

작성일: 2026-10-28  
Meta 앱: `linkzip` (`1065515856534011`)  
Instagram 앱 ID: `2226094621284170`  
검수 초안 ID: `1065527813199482`

## 현재 완료된 설정

- 앱 도메인: `linkzip.kr`
- 웹사이트 플랫폼: `https://linkzip.kr/`
- 개인정보처리방침: `https://linkzip.kr/privacy`
- 서비스 약관: `https://linkzip.kr/terms`
- 사용자 데이터 삭제 안내: `https://linkzip.kr/privacy`
- OAuth 리디렉션: `https://linkzip.kr/auth/instagram/callback`
- Webhook 콜백: `https://linkzip.kr/api/meta/instagram/webhook`
- 요청 권한:
  - `instagram_business_basic`
  - `instagram_business_manage_messages`
  - `instagram_business_manage_comments`

## 제출 전 남은 필수 자료

- 1024×1024 앱 아이콘 업로드 완료
  - 업로드 파일: `public/marketing/linkzip-meta-app-icon-1024.png`
- 검수자가 사용할 LinkZip 테스트 계정
  - 새 계정 생성 및 이메일 인증 완료
  - 계정 라벨·공개 프로필: `meta-review` / `https://linkzip.kr/meta-review`
  - Meta 검수자 지침에 로그인 정보 교체 및 자동 저장 완료
  - 비밀번호는 보안을 위해 이 문서에 기록하지 않음
- 연결할 Instagram 프로페셔널 테스트 계정: `grain.toon`
  - Instagram Business Login 연결 및 프로필·댓글·메시지 권한 승인 완료
- 공개 테스트 게시물 URL: `https://www.instagram.com/p/DSXImeviQAN/?img_index=1`
- 댓글 자동화 테스트 키워드: `댓글`
- 메시지 자동화 테스트 키워드: `댓글`
- 테스트 자동응답 문구: `링크집 Instagram 자동화 검수 테스트입니다.`
- 권한별 화면 녹화 파일
- 댓글 API 테스트 호출 완료 표시(반영까지 최대 24시간 가능)
- 데이터 처리 및 정부기관 요청 관련 사실 확인
- Meta 비즈니스 인증 완료 대기
  - `Graintoon` 포트폴리오의 `링크집` 인증이 검토 중
  - Meta 안내 예상 기간: 영업일 기준 약 2일

## Webhook 상태

- Firebase/Google Cloud Secret Manager에서 `META_WEBHOOK_VERIFY_TOKEN` 활성 버전 1 확인 완료
- 콜백 URL: `https://linkzip.kr/api/meta/instagram/webhook`
- Meta는 앱이 공개 상태가 되기 전에는 Webhook의 `확인 및 저장` 버튼을 비활성화함
- 보안을 위해 검증 토큰의 실제 값은 이 문서에 기록하지 않음

## 웹 플랫폼 검수자 지침 초안

### Where can we find your app?

```text
https://linkzip.kr/
```

### How to access and test the app

```text
LinkZip is a web-based link-in-bio and marketing tool for creators and businesses.

1. Open https://linkzip.kr/login and sign in with the reviewer credentials provided below.
2. Confirm the reviewer profile at https://linkzip.kr/meta-review.
3. Open the admin dashboard and go to Marketing > Instagram DM Automation.
4. Select Connect Instagram and complete Instagram Business Login with the provided Instagram professional test account.
5. Grant only the requested Instagram profile, comments, and messages permissions.
6. After connection, confirm the connected Instagram professional account identity, profile image, and media list.
7. Open the active rule for the keyword "댓글", then follow the permission-specific test steps supplied with this submission.

LinkZip does not use Facebook Login on the web platform. It uses Instagram Business Login and the Instagram Graph API for the three requested Instagram permissions.
```

### Reviewer credentials

```text
LinkZip reviewer account
Email: [REVIEWER_EMAIL]
Password: [REVIEWER_PASSWORD]
Account label: meta-review
Public profile: https://linkzip.kr/meta-review

Instagram professional test account
Username: [INSTAGRAM_TEST_USERNAME]
Access method: [INSTRUCTIONS THAT DO NOT DISCLOSE AN INSTAGRAM PASSWORD IN THE REVIEW FORM]
```

## 권한별 사용 설명 초안

### `instagram_business_basic`

```text
LinkZip uses instagram_business_basic to connect an Instagram professional account and display the account identity and media needed to configure automation rules. After the user completes Instagram Business Login, LinkZip reads the account ID, username, name, profile picture, and media list. The connected account is shown in the LinkZip admin dashboard so the account owner can confirm the correct professional account and select posts for comment automation.

This permission is also a dependency for the requested message and comment management permissions. LinkZip stores access tokens encrypted, uses the data only to provide the account owner's requested Instagram automation, and does not sell the data or use it for advertising.
```

화면 녹화에 포함할 내용:

1. LinkZip 로그인
2. `Marketing > Instagram DM Automation` 이동
3. `Connect Instagram` 선택
4. Instagram Business Login 및 권한 승인
5. 연결된 계정의 사용자명·프로필 이미지·게시물 표시 확인

### `instagram_business_manage_messages`

```text
LinkZip uses instagram_business_manage_messages to receive message webhook events for the Instagram professional account connected by its owner and to send a configured reply when the incoming message text matches an active keyword rule. The account owner creates the keyword and response in LinkZip and may include an optional URL or button in the response.

LinkZip does not send unsolicited messages. It ignores self-authored messages to prevent loops, records delivery state for reliability, and only responds on behalf of the professional account that explicitly connected to LinkZip.
```

화면 녹화에 포함할 내용:

1. 테스트 키워드 및 답장 규칙 생성
2. 별도 Instagram 계정에서 프로페셔널 계정으로 키워드 DM 전송
3. LinkZip이 설정된 답장을 자동 전송하는 장면
4. LinkZip 관리 화면에서 연결 상태와 규칙 확인

### `instagram_business_manage_comments`

```text
LinkZip uses instagram_business_manage_comments to receive comment webhook events for posts belonging to the connected Instagram professional account. When a comment matches an active keyword rule and the configured post targeting, LinkZip sends the account owner's configured public reply and/or private response. The account owner can target selected posts, all posts, or exclude specific posts.

LinkZip uses this permission only for automation configured by the professional account owner. It does not harvest comments or use comment data for advertising.

Public test post: https://www.instagram.com/p/DSXImeviQAN/?img_index=1
Test keyword: 댓글
Expected result: [EXPECTED_PUBLIC_REPLY_AND_OR_PRIVATE_REPLY]
```

화면 녹화에 포함할 내용:

1. 공개 테스트 게시물 선택
2. 키워드와 공개/비공개 답장 규칙 생성
3. 별도 Instagram 계정으로 해당 게시물에 키워드 댓글 작성
4. 30초 이내 공개 답글 또는 비공개 답장이 도착하는 장면
5. 제출 전에 실제 댓글 API 테스트 호출 완료

## 데이터 처리 답변 준비

다음 항목은 사용자 확인 후 Meta 양식에 입력 완료했다.

- Meta 플랫폼 데이터에 접근하는 서비스 제공업체: Google LLC (Google Cloud Platform / Firebase)
  - 범주: IT 솔루션 및 서비스(클라우드 스토리지 및 처리 포함)
  - 처리 위치: 대한민국, 미국
- 데이터 처리 책임 법인/사업자명: `링크집`
- 국가: 대한민국
- 최근 12개월 국가안보 관련 정부기관 데이터 요청 수신 여부: 없음(사용자 확인 완료)
- 정부기관 요청 처리 정책:
  - 요청의 법적 유효성 검토
  - 위법하거나 과도한 요청에 대한 이의 제기
  - 제공 데이터 최소화
  - 요청과 대응의 문서화

## Meta 검수 초안 입력 상태

- 앱 설정: 100%
- 데이터 처리: 100%
- 검수자 지침: 100%
- 검수자 계정: 새 `meta-review` 계정으로 교체 및 자동 저장 완료
- 권한별 사용 설명: 3개 모두 입력 및 저장
  - `instagram_business_basic`
  - `instagram_business_manage_messages`
  - `instagram_business_manage_comments`
- 인증: `링크집` 비즈니스 인증 검토 중
- 허용되는 사용 방법 완료를 위해 남은 항목:
  - 권한 3개 각각의 종단간 스크린캐스트
  - 권한 3개 각각의 허용되는 사용 방법 준수 동의
  - `instagram_business_manage_comments` 필수 API 테스트 호출 1회(현재 0/1)
- 운영 연결 준비 상태:
  - 새 검수 이메일을 Instagram 자동화 허용 목록에 추가하고 Firebase Hosting 운영 배포 완료
  - `listInstagramMedia` 조회 범위를 60개에서 100개로 확장한 단일 함수 운영 배포 완료
  - 함수 테스트 79개 통과
  - 제공된 공개 테스트 게시물 선택 완료
  - 키워드 `댓글`, 비공개 자동 DM `링크집 Instagram 자동화 검수 테스트입니다.`, 공개 댓글 답글 없음으로 규칙 저장
  - 관리 화면에서 활성화된 규칙 1개 및 `작동중` 상태 확인

## 제출 직전 체크리스트

- [x] 앱 아이콘 업로드 후 앱 설정 100% 완료 상태 확인
- [x] 검수자 테스트 계정 생성·이메일 인증·공개 프로필 확인
- [ ] 검수자 테스트 계정이 제출 후에도 유지되는지 최종 확인
- [x] `grain.toon` Instagram Business Login 및 요청 권한 3개 연결
- [x] 지정 게시물의 `댓글` 키워드 자동 DM 규칙 활성화
- [ ] 권한별 화면 녹화 업로드
- [x] 공개 게시물 URL과 테스트 키워드 입력
- [ ] 댓글 API 테스트 완료 표시 확인(현재 0/1)
- [x] 데이터 처리 답변 입력 완료
- [x] 검수자 로그인 정보와 웹 접근 지침 입력 완료
- [x] 권한별 사용 설명 입력 완료
- [ ] 권한별 허용되는 사용 방법 준수 동의
- [ ] 비즈니스 인증 완료(Meta 검토 중, 영업일 기준 약 2일 안내)
- [ ] 앱 공개 전환 승인 후 Webhook 콜백 URL과 검증 토큰 저장
- [ ] 모든 동의 체크박스의 의미 확인
- [ ] 최종 `검수를 위해 제출` 클릭 전 별도 승인
- [ ] 검수 승인 후에만 앱 공개 전환 여부 결정
