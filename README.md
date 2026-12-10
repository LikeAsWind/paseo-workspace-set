# Paseo Workspace Set Plugin

面向全栈多仓库协同开发的 Paseo 插件。借鉴 **DeepSeek Super-agent**（Router/Worker 分离、不可变作用域、注意力最小化）与 **Magpie**（三栏意图连线路由）设计。

## 安装与调试

```bash
npm install
npm run typecheck
paseo plugin install /absolute/path/to/paseo-workspace-set
paseo plugin ls
```

修改源码后热重载并查看后台 Hook 日志：

```bash
npm run typecheck
paseo plugin reload workspace-set
paseo plugin logs workspace-set
```
