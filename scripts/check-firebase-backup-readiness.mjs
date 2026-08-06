import {spawnSync} from "node:child_process";

const DEFAULT_PROJECT = "profilelinks-d81ec";
const DEFAULT_STORAGE_BUCKET = "profilelinks-d81ec.firebasestorage.app";
const DEFAULT_BACKUP_BUCKET = "profilelinks-d81ec-backups";
const DEFAULT_STORAGE_TRANSFER_JOB = "transferJobs/linkzip-storage-daily-backup";
const cloudMode = process.argv.includes("--cloud");

const normalizeBucket = (value) => value.trim().replace(/^gs:\/\//, "").replace(/\/$/, "");
const commandExists = (command) => {
  const result = spawnSync(command, ["--version"], {encoding: "utf8"});
  return !result.error && result.status === 0;
};

const resolveFirebaseCli = () => {
  if (commandExists("firebase")) return {command: "firebase", prefix: []};

  const result = spawnSync("npx", ["--offline", "firebase-tools", "--version"], {
    encoding: "utf8",
  });
  if (!result.error && result.status === 0) {
    return {command: "npx", prefix: ["--offline", "firebase-tools"]};
  }

  return null;
};

const project = (process.env.LINKZIP_GCP_PROJECT || DEFAULT_PROJECT).trim();
const backupBucket = normalizeBucket(process.env.LINKZIP_BACKUP_BUCKET || DEFAULT_BACKUP_BUCKET);
const storageBucket = normalizeBucket(process.env.LINKZIP_STORAGE_BUCKET || DEFAULT_STORAGE_BUCKET);
const storageTransferJob = (
  process.env.LINKZIP_STORAGE_TRANSFER_JOB || DEFAULT_STORAGE_TRANSFER_JOB
).trim();
const failures = [];
const warnings = [];

const ok = (message) => console.log(`✓ ${message}`);
const fail = (message) => {
  failures.push(message);
  console.error(`✗ ${message}`);
};
const warn = (message) => {
  warnings.push(message);
  console.warn(`! ${message}`);
};

console.log(`LinkZip Firebase 백업 준비 점검 (${cloudMode ? "읽기 전용 클라우드 조회" : "로컬"})`);
console.log(`프로젝트: ${project}`);
console.log(`운영 Storage: gs://${storageBucket}`);

if (!/^[-a-z0-9:.]+$/i.test(project)) fail("LINKZIP_GCP_PROJECT 형식이 올바르지 않습니다.");
else ok("프로젝트 ID 형식");

if (!backupBucket) {
  fail("LINKZIP_BACKUP_BUCKET을 실제 백업 버킷명으로 지정해야 합니다.");
} else if (!/^[-a-z0-9._]+$/i.test(backupBucket)) {
  fail("LINKZIP_BACKUP_BUCKET 형식이 올바르지 않습니다.");
} else if (backupBucket === storageBucket) {
  fail("백업 버킷과 운영 Storage 버킷은 달라야 합니다.");
} else {
  ok(`분리된 백업 대상: gs://${backupBucket}`);
}

const hasGcloud = commandExists("gcloud");
const firebaseCli = resolveFirebaseCli();
if (hasGcloud) ok("gcloud CLI 사용 가능");
else fail("gcloud CLI를 찾을 수 없습니다.");
if (firebaseCli) ok("Firebase CLI 사용 가능");
else warn("Firebase CLI와 npx를 찾을 수 없어 Auth 내보내기를 실행할 수 없습니다.");

const runReadOnly = (label, command, args) => {
  const result = spawnSync(command, args, {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
  if (result.status === 0) {
    ok(label);
    const output = result.stdout.trim();
    if (output) console.log(output);
    return output;
  }
  const detail = (result.stderr || result.stdout || result.error?.message || "알 수 없는 오류")
    .trim()
    .split("\n")
    .slice(-3)
    .join("\n");
  fail(`${label} 실패${detail ? `\n${detail}` : ""}`);
  return null;
};

const parseFirebaseResult = (label, output) => {
  if (!output) return null;
  try {
    const payload = JSON.parse(output);
    if (payload.status !== "success") {
      fail(`${label} 응답이 성공 상태가 아닙니다.`);
      return null;
    }
    return payload.result;
  } catch {
    fail(`${label} JSON 응답을 해석할 수 없습니다.`);
    return null;
  }
};

if (cloudMode) {
  console.log("\n클라우드 리소스를 변경하지 않고 조회합니다.");

  if (firebaseCli) {
    const firebaseArgs = (args) => [
      ...firebaseCli.prefix,
      ...args,
      "--project", project,
      "--json",
      "--non-interactive",
    ];
    const databaseOutput = runReadOnly("Firestore 기본 데이터베이스 조회", firebaseCli.command, firebaseArgs([
      "firestore:databases:get", "(default)",
    ]));
    const database = parseFirebaseResult("Firestore 기본 데이터베이스", databaseOutput);
    if (database?.pointInTimeRecoveryEnablement === "POINT_IN_TIME_RECOVERY_ENABLED") {
      ok("Firestore PITR 활성화");
    } else if (database) {
      warn("Firestore PITR이 비활성화되어 최근 시점 복구 범위가 제한됩니다.");
    }
    if (database?.deleteProtectionState === "DELETE_PROTECTION_ENABLED") {
      ok("Firestore 데이터베이스 삭제 보호 활성화");
    } else if (database) {
      warn("Firestore 데이터베이스 삭제 보호가 비활성화되어 있습니다.");
    }

    const schedulesOutput = runReadOnly("Firestore 관리형 백업 일정 조회", firebaseCli.command, firebaseArgs([
      "firestore:backups:schedules:list", "--database", "(default)",
    ]));
    const schedules = parseFirebaseResult("Firestore 관리형 백업 일정", schedulesOutput);
    if (Array.isArray(schedules) && schedules.length > 0) {
      ok(`Firestore 관리형 백업 일정 ${schedules.length}개 구성`);
    } else if (schedules) {
      fail("Firestore 관리형 백업 일정이 없습니다.");
    }

    const backupsOutput = runReadOnly("Firestore 생성 백업 조회", firebaseCli.command, firebaseArgs([
      "firestore:backups:list",
    ]));
    const backups = parseFirebaseResult("Firestore 생성 백업", backupsOutput);
    const backupCount = Array.isArray(backups)
      ? backups.length
      : backups && typeof backups === "object"
        ? Object.keys(backups).length
        : 0;
    if (backupCount > 0) ok(`Firestore 복구 가능한 백업 ${backupCount}개 확인`);
    else if (backups) fail("Firestore 복구 가능한 백업이 아직 없습니다.");
  } else {
    fail("Firestore 관리형 백업 조회에는 Firebase CLI가 필요합니다.");
  }

  if (hasGcloud && backupBucket) {
    runReadOnly("GCP 프로젝트 조회", "gcloud", [
      "projects", "describe", project, "--format=value(projectId)",
    ]);
    runReadOnly("운영 Storage 버킷 조회", "gcloud", [
      "storage", "buckets", "describe", `gs://${storageBucket}`,
      "--format=value(name,location,uniform_bucket_level_access,public_access_prevention)",
    ]);
    runReadOnly("백업 버킷 보호 설정 조회", "gcloud", [
      "storage", "buckets", "describe", `gs://${backupBucket}`,
      "--format=yaml(name,location,uniform_bucket_level_access,public_access_prevention,versioning_enabled,soft_delete_policy,retention_policy)",
    ]);

    const transferJobOutput = runReadOnly("Storage 정기 백업 작업 조회", "gcloud", [
      "transfer", "jobs", "describe", storageTransferJob,
      `--project=${project}`, "--format=json",
    ]);
    if (transferJobOutput) {
      try {
        const job = JSON.parse(transferJobOutput);
        const source = job.transferSpec?.gcsDataSource?.bucketName;
        const destination = job.transferSpec?.gcsDataSink?.bucketName;
        const destinationPath = job.transferSpec?.gcsDataSink?.path;
        const interval = job.schedule?.repeatInterval;
        const deleteFrom = job.transferSpec?.transferOptions?.deleteObjectsFromSourceAfterTransfer
          || job.transferSpec?.transferOptions?.deleteObjectsUniqueInSink;

        if (job.status === "ENABLED") ok("Storage 정기 백업 작업 활성화");
        else fail(`Storage 정기 백업 작업 상태가 ENABLED가 아닙니다: ${job.status || "알 수 없음"}`);
        if (source === storageBucket
          && destination === backupBucket
          && destinationPath === "storage/current/") {
          ok("Storage 정기 백업 원본·대상 경로 일치");
        } else {
          fail("Storage 정기 백업 원본 또는 대상 경로가 예상 설정과 다릅니다.");
        }
        if (interval === "86400s") ok("Storage 정기 백업 주기: 매일");
        else fail(`Storage 정기 백업 주기가 매일이 아닙니다: ${interval || "알 수 없음"}`);
        if (deleteFrom) fail("Storage 정기 백업에 삭제 옵션이 활성화되어 있습니다.");
        else ok("Storage 정기 백업 삭제 옵션 비활성화");
      } catch {
        fail("Storage 정기 백업 작업 JSON 응답을 해석할 수 없습니다.");
      }
    }

    const operationsOutput = runReadOnly("Storage 최근 백업 실행 조회", "gcloud", [
      "transfer", "operations", "list", `--job-names=${storageTransferJob}`,
      `--project=${project}`, "--limit=1", "--format=json",
    ]);
    if (operationsOutput) {
      try {
        const operations = JSON.parse(operationsOutput);
        const latest = Array.isArray(operations) ? operations[0]?.metadata : null;
        if (latest?.status === "SUCCESS") {
          ok(`Storage 최근 백업 성공: ${latest.counters?.bytesCopiedToSink || "0"}바이트 복사`);
        } else {
          fail(`Storage 최근 백업이 성공 상태가 아닙니다: ${latest?.status || "실행 기록 없음"}`);
        }
      } catch {
        fail("Storage 최근 백업 실행 JSON 응답을 해석할 수 없습니다.");
      }
    }
  } else if (!hasGcloud) {
    fail("Storage 원본·백업 버킷 조회에는 gcloud CLI가 필요합니다.");
  }
}

console.log(`\n결과: 실패 ${failures.length}개, 경고 ${warnings.length}개`);
if (!cloudMode) console.log("원격 리소스는 조회하지 않았습니다. 설정 후 npm run backup:check:cloud 를 실행하세요.");
process.exitCode = failures.length > 0 ? 1 : 0;
