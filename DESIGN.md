# docsify 小说阅读网站 —— 设计文档（v2）

> 需求：纯静态、无构建、无生成脚本。把章节 md 上传到服务器指定目录，浏览器刷新即可阅读。
> 环境：Nginx 服务器；素材为每章一个 md 文件；约 10 本小说 × 500 章。

## 1. 核心思路

docsify 是浏览器端渲染，无法列出服务器目录。本方案利用 **Nginx autoindex_format json** 让浏览器能拿到目录下的文件清单：

```
上传 md 到 novels/<小说名>/ 目录
        │
        ▼
浏览器插件 fetch 目录清单（nginx autoindex 返回 JSON）
        │
        ▼
侧边栏自动出现小说 / 章节列表自动出现新章节 —— 无需任何其他操作
```

## 2. 总体架构

```
服务器（Nginx）
│
├── 静态托管站点根目录 /www/wwwroot/novels/
│   ├── index.html             docsify 入口 + 配置
│   ├── README.md              根路由占位页（必需：docsify 取不到 / 对应文件会走内置 404，不经 beforeEach；内容会被插件替换为书架）
│   ├── plugins/
│   │   └── auto-books.js      核心插件（浏览器端，唯一的代码）
│   ├── styles/
│   │   └── custom.css         阅读样式
│   └── novels/                 ← 用户唯一需要关心的目录
│       ├── 凡人修仙传/         小说目录（目录名 = 小说名）
│       │   ├── 第1章 风起.md
│       │   ├── 第2章 少年.md
│       │   └── ...
│       └── 诡秘之主/
│           └── ...
│
└── nginx 配置：/novels/ 开启 autoindex_format json
```

**没有任何脚本、没有任何生成文件**。日常使用只需：`上传 md 文件 → 刷新浏览器`。

## 3. Nginx 配置

```nginx
server {
    listen 80;
    server_name your-domain.com;      # 换成你的域名/IP
    root /www/wwwroot/novels;         # 换成你的站点目录
    index index.html;

    location /novels/ {
        autoindex on;                 # 目录列表
        autoindex_format json;        # 以 JSON 返回（nginx ≥ 1.7.9）
        charset utf-8;                # 中文文件名
        try_files $uri $uri/ /README.md;   # 兜底：小说目录索引请求返回根 README.md
                                          #（docsify 取不到文件会渲染内置 404，绕过插件）
    }
}
```

说明：
- 浏览器以 `Accept: application/json` 请求 `novels/凡人修仙传/`，nginx 即返回 `[{"name":"第1章 风起.md","type":"file","size":...}, ...]`
- 宝塔面板：网站 → 设置 → 配置文件，把 `location /novels/ {...}` 加进对应 server 块
- 若站点公网可访问（个人站），建议加一层 `auth_basic` 密码保护

## 4. 路由与交互流程

| 页面 | 路由 | 内容来源 |
|---|---|---|
| 书架首页 | `#/` | 插件从目录清单生成 |
| 章节列表 | `#/novels/<小说名>/` | 插件从目录清单生成 |
| 章节正文 | `#/novels/<小说名>/<文件名>.md` | docsify 原生渲染 md |

```
刷新页面
   → 插件 fetch novels/ 清单 → 侧边栏渲染小说名列表
点击《凡人修仙传》
   → 跳转 #/novels/凡人修仙传/ → 插件 fetch 该目录清单 → 主区渲染章节列表
点击「第1章 风起」
   → 跳转 #/novels/凡人修仙传/第1章 风起.md → docsify 渲染正文
   → 插件注入底部导航：上一章 / 返回目录 / 下一章，侧边栏高亮当前小说
```

## 5. 插件设计（plugins/auto-books.js，核心）

docsify 插件钩子分工：

| 钩子 | 职责 |
|---|---|
| `hook.beforeEach` | 拦截路由：`#/` → 返回生成的书架 markdown；`#/novels/<小说>/` → fetch 章节清单，返回生成的章节列表 markdown；章节路由 → 原样放行 |
| `hook.doneEach` | 渲染完成后：侧边栏高亮当前小说；章节页注入「上一章/下一章/返回目录」与面包屑 |
| `hook.ready` | 启动时 fetch `novels/` 清单，渲染侧边栏 |

关键实现点：

1. **获取清单**：`fetch(url, { headers: { Accept: 'application/json' } })`，过滤 `type === 'file' && 名称以 .md 结尾`
2. **自然排序**：`new Intl.Collator('zh', { numeric: true })`，保证「第10章」排在「第2章」后面
3. **链接编码**：生成章节链接时对文件名 `encodeURI`，兼容中文、空格、括号（如 `第1章 风起（上）.md`）
4. **启动时一次性预热全部清单**：`hook.ready` 时 fetch 小说列表 + 各小说章节列表（10×500 条约几百 KB），页面生成走同步缓存路径（docsify 4.13 的 beforeEach 异步支持不可靠，故页面生成全部同步化，冷缓存时用同步 XHR 兜底一次）
5. **上一章/下一章**：当前文件名在排序后的章节数组中定位 ±1；首章无上一章、末章无下一章
6. **章节列表 markdown 形如**：

```markdown
# 凡人修仙传

> 共 500 章

- [第1章 风起](第1章%20风起.md)
- [第2章 少年](第2章%20少年.md)
...
```

## 6. 目录与命名规范

- **小说目录名 = 小说名**（直接用中文，如 `凡人修仙传/`）——新建一个目录上传文件，侧边栏就自动多一本
- **章节文件名 = 章节名**，推荐格式 `第N章 标题.md`（如 `第1章 风起.md`），列表按文件名排序
- 章节正文首行写标题：`# 第1章 风起`（docsify 渲染为标题）
- 上传新章节：直接丢进对应小说目录，刷新即可，**顺序自动按文件名排**
- 不建议在小说目录里放非 md 文件（列表接口会忽略，但保持目录干净更好）

## 7. 功能清单（仅此而已，无二期）

1. 侧边栏小说列表（自动）
2. 章节列表页（自动）
3. 章节正文（docsify 渲染）
4. 上一章 / 下一章 / 返回目录 + 面包屑
5. 书架首页（自动列出所有小说）
6. 阅读样式：正文限宽、行距 1.8、暖色主题（styles/custom.css）

## 8. 实施步骤

1. 服务器建站：装 Nginx（宝塔或 apt），配置第 3 节的 autoindex json
2. 编写 `index.html`（docsify 基础配置：auto2top、无 _sidebar.md，侧边栏完全由插件接管）
3. 编写 `plugins/auto-books.js`（约 150 行，核心）
4. 编写 `styles/custom.css` 阅读样式
5. 上传一本样例小说验证 → 之后日常使用只有一件事：**上传 md 文件**

## 9. 注意事项

- **本地预览**：autoindex json 是 Nginx 专有能力，`docsify serve` 无法模拟。本地预览需装 Nginx（Windows 版或 Docker），或后续我提供一个仅本地用的 dev-server.js 模拟同样接口
- **Nginx 版本** ≥ 1.7.9（现代发行版均满足）
- **章节文件名重复**：同一目录下文件名必须唯一，追加章节时注意编号
- **特殊字符**：文件名避免 `#`、`?`、`%` 等 URL 保留字符（中文、空格、括号都没问题）
