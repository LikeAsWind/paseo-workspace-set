import type { DelegationView } from "../shared/schema";

export const delegationLabel: Record<DelegationView["phase"], string> = {
  assessing: "项目评估中", rejected: "已拒接", timed_out: "评估超时", preparing: "准备工作树",
  working: "执行中", ready: "已回报", blocked: "需要处理",
};
