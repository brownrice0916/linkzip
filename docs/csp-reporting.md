# CSP 위반 수집 운영 가이드

LinkZip은 운영 HTML에 `Content-Security-Policy-Report-Only`를 적용하고
`/api/security/csp-report`로 브라우저 위반 보고를 받는다. 정책은 아직
차단 모드가 아니므로 수집 결과를 검토하기 전까지 기존 기능을 막지 않는다.

## 현재 운영 상태

- 2026-08-04에 `application/csp-report` Buffer 본문 파싱과 Firestore 저장을
  운영에서 확인했다.
- 2026-08-04에 `cspViolationReports`, `clientErrorReports`,
  `publicRequestRateLimits`를 포함한 임시 컬렉션의 `expiresAt` TTL 정책을
  `firestore.indexes.json`에 선언하고 운영에 배포했다.
- `https://csp-collector-check.invalid/linkzip.js` 보고서는 수집기 자체 점검용이므로
  실제 허용 목록 판단에서 제외한다.
- 실제 주요 흐름을 최소 1주일 관찰한 2026-08-11 이후부터 강제 모드 전환을
  검토한다.

## 저장 방식

- Firestore 컬렉션: `cspViolationReports`
- 동일 날짜·문서 경로·차단 URL·지시자·소스 위치는 한 문서의 `count`로 집계
- URL의 계정정보, 쿼리 문자열, 해시를 제거
- 원문 코드 sample, referrer, 원 IP는 저장하지 않음
- 허용된 LinkZip 운영 호스트가 문서 URL인 보고서만 수락
- 요청당 최대 20건, IP 해시 기준 10분당 120회로 제한
- `expiresAt`은 마지막 수신 후 35일로 설정

`cspViolationReports.expiresAt`과 `publicRequestRateLimits.expiresAt`은 TTL 정책을
운영에 배포한 뒤 자동 삭제된다. TTL 삭제는 즉시 실행되지 않으며 만료 시점
이후 처리 지연이 있을 수 있다.

## 검토 순서

1. 최소 1주일 동안 데스크톱·모바일의 주요 사용자 흐름을 실행한다.
2. `effectiveDirective`, `blockedUrl`, `count` 순으로 반복 위반을 확인한다.
3. 실제 사용 중인 신뢰 도메인만 정책에 추가하고 브라우저 확장 프로그램이나
   위조 보고서는 허용 목록에 반영하지 않는다.
4. 로그인, 프로필, 주문, 결제, 소셜 로그인 위반이 사라진 후 별도 릴리스에서
   `Content-Security-Policy` 강제 모드로 전환한다.

수집 함수가 실패하면 브라우저 기능에는 영향이 없고 보고서만 누락된다.
함수의 5xx 오류율과 Firestore 쓰기량은 운영 모니터링 대상에 포함한다.
