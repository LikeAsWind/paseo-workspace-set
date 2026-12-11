import { ContextHelp } from "./ContextHelp";
import type { Ui } from "./ui";

const explanation = "契约可以填写任何共享约定，同名保存会更新原内容。\n\n保存：记录约定，后续新建或重开的会话会参考。\n\n广播：把已保存的约定补充给未结束的工单，等待 Worker 读取。";

export function ContractHelp({ ui }: { ui: Ui }) {
  return <ContextHelp ui={ui} title="共享契约说明" body={explanation} />;
}
