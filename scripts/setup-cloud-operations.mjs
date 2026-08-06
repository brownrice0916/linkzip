#!/usr/bin/env node

import {spawnSync} from "node:child_process";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const projectId = process.env.LINKZIP_GCP_PROJECT || "profilelinks-d81ec";
const notificationChannels = (process.env.LINKZIP_NOTIFICATION_CHANNELS || "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const billingAccount = (process.env.LINKZIP_BILLING_ACCOUNT || "").trim();
const monthlyBudget = (process.env.LINKZIP_MONTHLY_BUDGET || "").trim();
const apply = process.argv.includes("--apply");

const run = (args, {json = false} = {}) => {
  const result = spawnSync("gcloud", args, {encoding: "utf8", stdio: json ? "pipe" : "inherit"});
  if (result.error?.code === "ENOENT") {
    throw new Error("gcloud CLI가 없습니다. Google Cloud CLI 설치 후 다시 실행하세요.");
  }
  if (result.status !== 0) {
    const detail = json ? (result.stderr || result.stdout || "").trim() : "";
    throw new Error(`gcloud ${args[0]} 명령 실패${detail ? `: ${detail}` : ""}`);
  }
  return json ? JSON.parse(result.stdout || "[]") : undefined;
};

const policies = [
  {
    displayName: "LinkZip - payment integrity incident",
    documentation: {
      content: [
        "결제 승인·환불·자동 대사 중 운영자 확인이 필요한 이벤트가 발생했습니다.",
        "Firestore의 paymentIncidents 및 paymentMonitoringAlerts에서 open 항목을 확인하고",
        "docs/payment-monitoring-and-recovery.md 절차에 따라 토스 상점관리자와 대사하세요.",
        "이벤트 코드: ${log.extracted_label.event_code}, 주문번호: ${log.extracted_label.order_number}",
      ].join(" "),
      mimeType: "text/markdown",
    },
    conditions: [{
      displayName: "Structured payment-integrity error log",
      conditionMatchedLog: {
        filter: [
          'resource.type="cloud_run_revision"',
          'severity>="ERROR"',
          'jsonPayload.eventCategory="payment-integrity"',
        ].join(" "),
        labelExtractors: {
          event_code: "EXTRACT(jsonPayload.eventCode)",
          order_number: "EXTRACT(jsonPayload.orderNumber)",
        },
      },
    }],
    combiner: "OR",
    alertStrategy: {notificationRateLimit: {period: "300s"}, autoClose: "86400s"},
  },
  {
    displayName: "LinkZip - backend error",
    documentation: {
      content: "LinkZip 운영 Cloud Function에서 예상하지 못한 ERROR 로그가 발생했습니다. Cloud Logging에서 같은 execution_id의 전후 로그를 확인하세요.",
      mimeType: "text/markdown",
    },
    conditions: [{
      displayName: "Unexpected Cloud Function error log",
      conditionMatchedLog: {
        filter: [
          'resource.type="cloud_run_revision"',
          'severity>="ERROR"',
          'NOT jsonPayload.eventCategory="payment-integrity"',
          'NOT jsonPayload.message="Client application error reported"',
        ].join(" "),
      },
    }],
    combiner: "OR",
    alertStrategy: {notificationRateLimit: {period: "900s"}, autoClose: "86400s"},
  },
];

const validate = () => {
  if (!apply) return;
  if (!notificationChannels.length) {
    throw new Error("--apply에는 LINKZIP_NOTIFICATION_CHANNELS가 필요합니다.");
  }
  const invalidChannel = notificationChannels.find(
    (channel) => !new RegExp(`^projects/${projectId}/notificationChannels/[A-Za-z0-9_-]+$`).test(channel),
  );
  if (invalidChannel) throw new Error(`알림 채널 리소스 이름이 올바르지 않습니다: ${invalidChannel}`);
  if ((billingAccount && !monthlyBudget) || (!billingAccount && monthlyBudget)) {
    throw new Error("비용 예산은 LINKZIP_BILLING_ACCOUNT와 LINKZIP_MONTHLY_BUDGET을 함께 지정해야 합니다.");
  }
  if (monthlyBudget && !/^\d+(?:\.\d{1,2})?[A-Z]{3}$/.test(monthlyBudget)) {
    throw new Error("LINKZIP_MONTHLY_BUDGET은 50000KRW처럼 금액과 통화 코드로 입력하세요.");
  }
};

const main = () => {
  validate();
  if (!apply) {
    console.log(`프로젝트: ${projectId}`);
    console.log("생성 예정: 결제 무결성 알림, 백엔드 오류 알림");
    console.log("실제 생성은 환경 변수를 지정한 뒤 --apply를 붙여 실행하세요.");
    return;
  }

  run(["services", "enable", "monitoring.googleapis.com", "logging.googleapis.com", "--project", projectId]);
  const existingPolicies = run([
    "monitoring", "policies", "list", "--project", projectId, "--format=json",
  ], {json: true});
  const existingNames = new Set(existingPolicies.map((policy) => policy.displayName));
  const tempDirectory = mkdtempSync(join(tmpdir(), "linkzip-monitoring-"));
  try {
    for (const policy of policies) {
      if (existingNames.has(policy.displayName)) {
        console.log(`이미 존재하여 건너뜀: ${policy.displayName}`);
        continue;
      }
      const policyPath = join(tempDirectory, `${policy.displayName.replace(/[^A-Za-z0-9]+/g, "-")}.json`);
      writeFileSync(policyPath, JSON.stringify({...policy, notificationChannels}, null, 2));
      run(["monitoring", "policies", "create", "--project", projectId, `--policy-from-file=${policyPath}`]);
    }
  } finally {
    rmSync(tempDirectory, {recursive: true, force: true});
  }

  if (billingAccount && monthlyBudget) {
    const displayName = `LinkZip ${projectId} monthly budget`;
    const budgets = run([
      "billing", "budgets", "list", `--billing-account=${billingAccount}`, "--format=json",
    ], {json: true});
    if (budgets.some((budget) => budget.displayName === displayName)) {
      console.log(`이미 존재하여 건너뜀: ${displayName}`);
    } else {
      run([
        "billing", "budgets", "create",
        `--billing-account=${billingAccount}`,
        `--display-name=${displayName}`,
        `--budget-amount=${monthlyBudget}`,
        `--filter-projects=projects/${projectId}`,
        "--calendar-period=month",
        "--threshold-rule=percent=0.50",
        "--threshold-rule=percent=0.80",
        "--threshold-rule=percent=1.00",
        "--threshold-rule=percent=1.00,basis=forecasted-spend",
      ]);
    }
  }
};

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
