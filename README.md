# 映屿 · 免费多用户图床

React 实现的 MIUIX 风格紧凑界面，配合通透玻璃面板。默认使用系统黑白配色，并提供森林绿和雾蓝；浅色、灰黑色深色和跟随系统模式可独立设置并保存在浏览器。黑白配色使用中性灰阶，手机基础字号为 **11px**，桌面正文和主导航为 **14px**，支持桌面和手机。

首页示例相册自动滑动淡入淡出，可手动切换或暂停，也会随页面滚动滑动淡出。悬停、键盘聚焦、页面隐藏和离开视口时暂停自动轮播；系统开启“减少动态效果”后关闭自动轮播和位移动画。卡片、弹窗、按钮及首页区块有轻量过渡。

提供官网、用户工作台和管理后台。配额由管理员分配，用户免费申请扩容，没有支付流程。外部配额接口默认关闭，可以按需接入其他服务。

源码：[qiuyuxc/yingyu](https://github.com/qiuyuxc/yingyu)。

Android 原生客户端位于 [`android/`](android/README.md)，使用 Kotlin、Compose、Miuix 和液态玻璃底栏，支持 Android 8.0+（Android 13+ 启用折射效果）。提供用户工作台和精简的管理员图片管理、扩容审核；连接自建 HTTPS 站点。首次使用前需更新并重启本项目后端，构建与 API 说明见 Android 文档。

原创代码使用 [Apache License 2.0](LICENSE)，允许商业使用、修改和分发，保留版权、许可及必要声明。第三方依赖使用各自原有许可，完整文本及版权说明见 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)。示例照片适用 Unsplash License，来源记录在 [public/samples/README.md](public/samples/README.md)。

生产网页在 `/third-party-notices.txt` 提供项目许可及第三方声明，Docker 镜像也保留这些文件。更新依赖或示例图后运行 `npm run licenses:update`，将更新后的声明一起提交；生产构建会检查声明是否与当前依赖一致。

## 一键部署

准备一台 Linux 服务器和一个指向它的域名。需要 Git、curl、OpenSSL、tar；脚本使用 Docker Engine 与 Compose v2，添加 `--install-docker` 可在缺少 Docker 时通过官方安装脚本安装。

```sh
curl -fsSL https://raw.githubusercontent.com/qiuyuxc/yingyu/main/install.sh -o yingyu-install.sh
sudo bash yingyu-install.sh install --install-docker
```

按提示填写域名、选择 HTTPS 代理并创建管理员，密码输入隐藏。默认安装到 `/opt/yingyu`；普通用户运行时默认安装到 `~/yingyu`，也可使用 `--dir /your/path`。安装会生成固定加密密钥、构建镜像、初始化管理员并等待服务健康检查通过。

可直接指定域名和代理方式：

```sh
sudo bash yingyu-install.sh install --install-docker \
  --domain images.example.com --proxy caddy
```

- `caddy`：自带 Caddy 自动申请并续期 HTTPS 证书。域名需要指向服务器，开放 TCP 80/443；UDP 443 用于 HTTP/3。
- `external`：使用已有的 Nginx、Caddy 等 HTTPS 代理，将站点转发到 `127.0.0.1:8787`。添加 `--port 18888` 可更换本机转发端口，容器内部仍使用 8787。代理应传递真实客户端地址，API 仅对本机发布端口。

配置保存在安装目录的 `.env`，权限为 `600`。重复安装和更新保留原文件及密钥；更换域名时修改其中的 `PUBLIC_URL`、`YINGYU_DOMAIN`，然后运行 `start`。使用自带 Caddy 时 `COMPOSE_PROFILES=https`，已有代理时留空。多个实例可在首次安装前设置不同的 `YINGYU_PROJECT_NAME`，并使用不同目录和本机端口。

非交互安装需要指定 `--domain`、`--proxy` 并添加 `--skip-admin`，随后在交互终端运行 `admin`；创建首位管理员前不能开放注册。脚本不通过命令参数传递管理员密码。

```sh
sudo bash /opt/yingyu/install.sh admin --dir /opt/yingyu
sudo bash /opt/yingyu/install.sh status --dir /opt/yingyu
sudo bash /opt/yingyu/install.sh logs --dir /opt/yingyu
```

### 更新与备份

```sh
sudo bash /opt/yingyu/install.sh backup --dir /opt/yingyu
sudo bash /opt/yingyu/install.sh update --dir /opt/yingyu
```

更新要求 Git 工作区干净，使用 `main` 分支的快进更新。先构建新镜像，再短暂停止应用，保存更新前的数据库、本地对象和 `.env`，然后启动新版并等待健康检查。构建或备份失败时还原源码及原镜像引用，保留原服务；开始数据库迁移后的启动失败会保留快照及新版源码，便于查看日志排查。数据库升级在启动时自动完成。

从 **v0.3.0 升级到 v0.4.0** 时，请保留原有的 `ENCRYPTION_KEY`。首次启动会将 SQLite 结构从版本 8 升到 9，沿用当前默认存储，新增 Telegram 文件记录、反馈工单和防刷配置。人机验证默认关闭。计划启用时，先更新 Android 客户端，再在「管理后台 → 安全与防刷」测试配置并选择验证场景。

快照保存在 `backups/时间-随机标识/`，目录权限为 `700`，包含：

| 文件 | 内容 |
| --- | --- |
| `data.tar.gz` | Docker 数据卷中的 SQLite 数据库、本地图片与头像 |
| `.env` | 对应的站点配置和加密密钥 |
| `revision` | 对应的 Git 提交 |

备份时应用会短暂停止，完成后恢复运行；失败快照不会生成完整的 `data.tar.gz`。请将完整快照复制到独立的备份位置。S3、R2、WebDAV 和 Telegram 中的远端对象需在对应存储另行备份，快照保存的是它们在数据库中的记录及连接配置。

需要恢复时，先停止服务，并保存当前数据。将快照中的 `.env` 放回安装目录，切换到 `revision` 记录的源码版本并构建镜像，再通过临时容器将 `data.tar.gz` 解压回 `/app/data` 数据卷，最后运行 `start`。恢复代码、数据库和加密密钥应使用同一份快照。

`stop` 停止服务并保留数据卷。脚本提供部署互斥锁，防止备份与更新同时修改同一实例。使用自己的 GitHub 分支时，可通过 `YINGYU_REPO_URL` 和 `YINGYU_BRANCH` 指定源码仓库与分支。

## 本地运行

需要 **Node.js 22.13 或更新版本**、npm。数据保存在 `data/`，默认使用本地存储，可直接运行。

```sh
npm ci
cp .env.example .env
npm run setup
npm run dev
```

`setup` 会在终端提示输入首位管理员的邮箱、名称和密码，密码输入隐藏，至少 10 个字符。已有管理员时不会覆盖账号。

访问 **http://localhost:5173**。用户注册后可上传图片，管理员登录后通过侧栏的“管理后台”管理站点。

需要直接给手机 App 联调时，运行 `npm run build && npm run preview:local`，按输出的局域网地址访问。此命令创建独立的本地测试数据与测试账号，预置示例图片和待审核的扩容申请；账号文件位于 `data/local-app-preview/accounts.json`。`npm run preview:local -- status` 查看状态，`npm run preview:local -- stop` 停止服务。Android Debug 包支持本地 HTTP 地址，详细说明见 [Android 文档](android/README.md)。

开发前端监听 `0.0.0.0:5173`，API 默认监听 `127.0.0.1:8787`。如果通过其他主机名或 IP 访问，把 `.env` 中的 `PUBLIC_URL` 改为浏览器使用的完整站点地址；API 会校验该来源。

## 功能

- 图片：批量选择、拖拽、剪贴板粘贴、三个并发上传任务、上传进度和失败重试。支持 JPG、PNG、GIF、WebP、AVIF，默认单张 20 MB。
- 资源库：网格与列表、名称搜索、排序、公开与私密筛选、收藏、相册、批量移动和删除。
- 分享：图片直链、Markdown、HTML、BBCode。私密原图需所有者登录；管理员可通过网页登录审核。
- 账户：名称、密码、登录邮箱、外观、个人 API 令牌和 S3 上传凭据。更换邮箱需验证当前密码和新邮箱验证码。修改密码或邮箱会撤销其他会话和已有访问凭据。
- 配额：默认 1 GB，可在站点设置中调整新用户额度。用户提交所需**总配额**及用途，管理员批准、退回或直接调额。
- 后台：站点统计、用户和图片管理、扩容审核、存储管理、公告、注册开关、上传上限和操作记录。
- 工作台和 Android「我的 → 问题反馈」可提交问题、追问和查看回复。登录遇到问题时，可从首页、登录页或 `/feedback` 提交访客反馈。请保存提交后生成的查询码，持有此码即可查看和补充该条反馈。管理员在「反馈管理」回复、关闭或重新打开工单，站点概览显示待回复数量。
- 公告：用户登录后才展示大公告，未登录页面不弹出；“公告中心”保存已发布的历史公告。后台独立的“公告管理”支持草稿、预览、发布、撤回、删除和图片页横条设置。只弹最新一条启用弹窗的公告；“不再弹出”按账号和当前公告版本在浏览器内记忆，内容更新后重新提醒。图片页的小公告关闭后也按账号和内容保存在当前浏览器，刷新、切换页面或重新登录后保持隐藏，内容更新后再次显示。正文保留换行，最多 10000 字。
- 引导：每个账号在当前浏览器首次进入个人工作台时自动提供操作引导。跟随高亮控件完成进入上传页、选图、选择可见性、上传和复制链接，操作成功后自动推进；失败时停留并支持重试。可随时退出，右上角指南针可重新开启。
- 导航：手机在页面空白或非交互区域右滑打开侧栏，左滑收起；竖向滚动、输入框和横向滚动区域保留原操作。右上角头像提供账户设置和退出登录菜单。
- 头像：当前头像免费，支持最多 10 个占配额的历史头像，可直接换回。关闭头像库后历史头像保留 7 天，最后 3 天在“我的图片”页提醒；重新开启可取消到期计划。
- 统计：近七日上传使用折线图，可切换图片数和上传量，点击日期或数据点查看当天明细。

上传前用 SQLite 事务预留空间，并发上传不能超过总额度。存储删除成功后才返还空间。失败上传无法清理时保留预留空间，可在后台“未完成任务”中处理；任务停止超过 10 分钟后可清理，同一任务只能返还一次空间。

## 接入存储

进入“管理后台 → 存储管理 → 添加存储”。保存后测试连接，确认写入、读取、删除正常，再设为默认。

| 类型 | 配置 |
| --- | --- |
| 本地 | 开箱可用，对象位于 `data/objects/` |
| Amazon S3 | 填写存储桶的 Region，预填对应的服务端点 |
| MinIO | 填写 MinIO 的 S3 API 地址，默认使用路径式寻址 |
| 腾讯云 COS | 填写存储桶的 Region，桶名含 APPID 后缀，使用 SecretId 和 SecretKey |
| Backblaze B2 | 使用存储桶的 S3 Endpoint 和对应 Region，凭据填写 `keyID` 和 `applicationKey` |
| Wasabi | 填写存储桶的 Region，预填对应的 S3 服务端点 |
| DigitalOcean Spaces | 端点填写桶所在数据中心，例如 `https://sgp1.digitaloceanspaces.com`，签名 Region 用 `us-east-1` |
| 自定义 S3 兼容存储 | 填写服务端点、存储桶、Region 和密钥，按服务要求选择寻址方式 |
| Cloudflare R2 | HTTPS 账户端点、存储桶、S3 Access Key ID 和 Secret Access Key；Region 自动使用 `auto` |
| WebDAV | 完整服务端点、存储目录、用户名、密码或应用密码 |
| Telegram | Bot Token 和聊天 ID，支持数字 ID 或 `@频道名` |

R2 的常规端点形如 `https://<32 位账户 ID>.r2.cloudflarestorage.com`。使用 Cloudflare R2 的 **S3 API 凭据**，授予所选存储桶的对象读写权限。配置依据：[Cloudflare AWS SDK v3 示例](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/)。

图片链接统一使用本站的 `/i/:id`，默认由服务器读取存储内容，存储桶可以保持私有。

R2 和 S3 配置支持可选的 **加速域名**，例如 `https://images.example.com`，也支持 Workers 反代的路径前缀。填写后，公开图片经本站检查状态，再以不缓存的 302 跳转至“加速域名 + 对象路径”；上传和删除仍使用原 S3 API。加速域名可随时修改，已有图片链接不变。私密图片与历史头像仍通过本站鉴权读取，不跳转到加速域名。

加速域名对应的反代需自行限制私密对象访问；直接公开整个存储桶会绕过本站的访问校验，已缓存的图片也需在反代端管理缓存。参考：[Cloudflare R2 自定义域名与访问控制](https://developers.cloudflare.com/r2/buckets/public-buckets/)。

切换默认存储只影响后续上传，已有图片仍从其原存储读取。仍有图片的存储不能删除或修改其位置。后台不返回完整密钥；密钥以 AES-256-GCM 加密保存，编辑时留空保留旧值。

### Telegram 存储

1. 用 `@BotFather` 创建机器人，将其加入专用私有频道，授予发帖和删除消息权限。服务器需能访问 `https://api.telegram.org`。
2. 在「存储管理 → 添加存储」选择 Telegram，填入 Bot Token 和频道 ID，保存后点击「测试连接」。测试会发送、回读并删除一个加密文件。测试通过后设为默认存储。
3. 每个文件用独立密钥加密后以文档发送，图床用数据库保存文件标识和加密后的解密材料。恢复需要数据库、对应的 `ENCRYPTION_KEY` 和同一机器人的访问权限。已有文件时可更新同一机器人的 Token。更换机器人或频道请新建配置。

Telegram 云端 Bot API 的下载上限为 20 MB，图床按此限制和站点上限中的较小值接收新图片。删除时，48 小时内的消息由机器人删除，远端操作失败可重试。超过 48 小时后，图床移除本站的文件记录与密钥、归还配额，聊天中可能留有密文。历史备份仍可能包含旧的解密材料。[文件限制](https://core.telegram.org/bots/faq#how-do-i-download-files) · [消息删除规则](https://core.telegram.org/bots/api#deletemessage)

## 安全与防刷

「管理后台 → 安全与防刷」可按 IP、邮箱或账号调整登录、注册、邮件、图片上传与读取、头像上传和反馈的请求上限。每项显示计数时间段。网页、App、个人 API 和 S3 上传共用账号上传限额。规则保存在数据库，计数按服务进程维护，重启后重新计数。超限返回 `Retry-After`，HTTP 接口返回 429，S3 返回 503 `SlowDown`。

人机验证默认关闭。选择服务，填写配置，先保存并点击「测试已保存的配置」。验证通过后勾选登录、注册或反馈场景，打开「启用人机验证」再保存。启用后，网页和 Android 对应请求都需要服务端验证。新版 Android 客户端通过站点的 `/captcha` 页面获取验证结果。启用前请更新客户端。

- **Cap** 使用自托管实例地址、Site Key 和该站点的 Secret Key。实例地址可含路径前缀，例如 `https://cap.example.com`，程序会自动拼接 Site Key。请在 Cap 中允许图床来源。组件与 WASM 文件由本站提供，浏览器请求挑战，图床服务器调用 `siteverify`。[Cap 接入说明](https://capjs.js.org/guide/)
- **极验 4.0** 填写 Captcha ID 和 Captcha Key，在极验后台配置图床域名。浏览器加载极验组件，服务器调用极验二次校验接口。[极验服务端文档](https://docs.geetest.com/gt4/apirefer/api/server)

验证私钥加密保存。编辑时留空可沿用原配置的私钥，更换服务、实例地址或站点标识时需重新填写。验证服务异常时，对应操作会提示稍后重试。

## SMTP 与邮件

进入“管理后台 → 邮件设置”，填写 SMTP 主机、端口、连接加密、用户名、密码或邮箱授权码、发件邮箱和名称。常用组合为 **465 + TLS** 或 **587 + STARTTLS**，填写后保存并发送测试邮件。不加密模式适用于内网 SMTP 服务。密码加密保存在数据库，后台不会回传明文，编辑时留空保留原值。

邮件服务默认关闭，配置好后可分别启用以下用途：

- 找回密码：登录页提供邮箱找回入口，重置链接 30 分钟有效且只能使用一次。完成后撤销全部登录会话、个人 API 令牌及旧重置链接。
- 注册验证：注册后直接进入 **6 位验证码** 输入页，验证码 10 分钟有效。验证成功自动登录工作台。60 秒后可重发，新验证码会替换旧验证码，错误尝试最多 5 次。未验证前不能登录或访问个人 API，原有账号和首位管理员升级后仍可正常登录。
- 更换登录邮箱：在“账户设置 → 登录邮箱”验证当前密码，再向新邮箱发送 **6 位验证码**。验证码 10 分钟有效，60 秒后可重发，最多尝试 5 次。刷新页面可继续未完成的验证，也可取消。确认前原邮箱继续有效；成功后保留当前登录，撤销其他会话、全部个人 API 令牌及旧找回链接，并向原邮箱发送通知。账户图片、头像、相册和配额保留。
- 扩容与审核：向申请人发送回执和审核结果，通知管理员处理申请，直接调额也会通知用户。审核通知可指定邮箱，留空时发给已启用的管理员。

邮件使用内置 HTML 模板，同时附带纯文本版本；动态内容会转义。邮件中的站点链接使用 `PUBLIC_URL`，因此请设置成用户实际访问的站点地址。找回密码和重发接口限制频率，返回相同提示以避免直接暴露邮箱是否已注册。验证和重置令牌仅以哈希保存，不会出现在发送日志中。

最近 100 次发送结果保留在数据库，后台展示最近 30 次。显示“服务器已接受”表示 SMTP 接受邮件；最终到达收件箱取决于邮件服务商。发送失败不会撤销配额申请或审批结果，用户可在站内查看结果。邮件验证或重置失败时可以重新申请发送。

## 头像与保留期

在“账户设置 → 头像与头像库”上传头像，单个最大 5 MB。头像存入当前默认存储，切换存储后旧头像仍从原存储读取，仍有头像的存储配置不能删除或迁移路径。

当前头像不占配额。开启头像库后，上传新头像前会预留旧头像所需的额度，完成替换后旧头像进入历史库并计入用量；切换回历史头像时，只按新旧历史头像大小的差额调账。满 10 个历史头像或额度不足时，需要先删除历史头像或扩容。未开启时，被替换的头像直接删除。

关闭头像库时，已有历史头像保留 7 天并继续占配额，之后被替换的当前头像直接删除。最后 3 天会出现可关闭的到期提醒；到期前重新开启可取消清理。服务启动和运行期间每分钟检查到期记录，删除成功后归还额度，当前头像不受影响。存储故障时保留待清理记录并自动重试，也可在头像设置中手动重试；未删除成功的历史文件仍占额度。

## 构建与启动

```sh
npm run build
PUBLIC_URL=http://localhost:8787 npm start
```

构建产物为 `dist/` 和 `dist-server/`。上述命令在 **http://localhost:8787** 同时提供前端、API 和原图，支持前端路由刷新。

GitHub Actions 在 `main` 通过测试后构建并推送 `ghcr.io/qiuyuxc/yingyu:main`，镜像支持 `linux/amd64` 和 `linux/arm64`。推送与 `package.json` 和 Android `versionName` 一致的 `v*` 标签后，Release 工作流会运行完整 CI、发布版本镜像和 `latest`，并将签名的 Android Release APK 与 SHA256 校验值发布到 GitHub Releases。预发布版本使用独立版本标签。

CI 使用仓库的 `GITHUB_TOKEN` 推送 GHCR。Android 签名使用仓库 Secrets 中的 `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS` 和 `ANDROID_KEY_PASSWORD`。后续版本应使用同一签名证书以支持覆盖安装。

线上运行时，在 `.env` 中设置：

```dotenv
NODE_ENV=production
HOST=127.0.0.1
PORT=8787
PUBLIC_URL=https://images.example.com
DATA_DIR=./data
ENCRYPTION_KEY=替换为固定的64位十六进制密钥
QUOTA_INTEGRATION_TOKEN=
```

生成密钥：

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

在 HTTPS 反向代理后启动服务，将该域名转发到 `127.0.0.1:8787`。`PUBLIC_URL` 决定外链地址和允许的请求来源，必须与实际地址一致。

开发环境会自动生成 `data/.encryption-key`。已有存储配置时，将它的值用于生产 `ENCRYPTION_KEY`，避免更换密钥后无法解密原凭据。备份数据目录及对应密钥；服务停止后再复制 SQLite 文件，或使用 SQLite 的备份工具。

## API 上传

在“账户设置 → API 访问令牌”创建令牌，完整令牌只展示一次。

```sh
curl 'http://localhost:5173/api/images' \
  -H 'Authorization: Bearer 你的个人令牌' \
  -F 'file=@/path/to/photo.jpg' \
  -F 'visibility=public'
```

可选 `albumId` 字段。成功返回 `{ image, user }`，其中 `image.url` 是原图链接。个人令牌只访问本人资源，管理员个人令牌也不能调用后台接口。

常用接口：

| 请求 | 用途 |
| --- | --- |
| `GET /api/images` | 图片列表，支持 `page`、`limit`、`search`、`sort`、`starred`、`albumId`、`visibility` |
| `POST /api/images` | `multipart/form-data` 上传 |
| `PATCH /api/images/:id` | 名称、收藏、相册、可见性 |
| `DELETE /api/images/:id` | 删除并返还空间 |
| `GET /api/albums` / `POST /api/albums` | 相册列表与创建 |
| `GET /api/auth/me` | 当前用户及配额 |
| `GET /api/quota/requests` / `POST /api/quota/requests` | 免费扩容申请 |

### 用 S3 接入 Twikoo 评论图片

在网页的「账户设置 → S3 上传凭据」或 Android 的「我的 → 账户设置 → 高级功能 → S3 上传凭据」创建凭据并复制连接配置。页面顶部显示可复制的 S3 端点、Region 和寻址方式。Secret Access Key 只在创建时显示。将以下值填入支持 S3 图床的 Twikoo 管理面板。 [Twikoo 图片上传文档](https://twikoo.js.org/faq.html#vercel%E3%80%81%E7%A7%81%E6%9C%89%E9%83%A8%E7%BD%B2%E6%97%A0%E6%B3%95%E4%B8%8A%E4%BC%A0%E5%9B%BE%E7%89%87)

| Twikoo 配置项 | 值 |
| --- | --- |
| `IMAGE_CDN` | `s3` |
| `S3_ENDPOINT` | 映屿端点，例如 `https://images.example.com/s3` |
| `S3_BUCKET`、`S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY` | 创建凭据时显示的值 |
| `S3_REGION` | `us-east-1` |
| `S3_FORCE_PATH_STYLE` | `true` |
| `S3_PATH_PREFIX` | 可选，例如 `twikoo` |
| `S3_CDN_URL` | 留空，直接使用映屿的图片链接 |

上传到当前默认存储，遵循映屿的图片格式和单张大小限制，计入创建凭据的账号配额，并出现在“我的图片”。图片默认公开，地址形如 `https://images.example.com/s3/<Bucket>/<对象键>`。在映屿设为私密或删除后，公开链接会失效。撤销凭据会停止新的签名请求，已发布的公开图片链接仍可访问。

接口使用路径式寻址和请求头 SigV4，支持单次 `PutObject`、`GetObject`、`HeadObject`、`DeleteObject` 和 `HeadBucket`。同一对象键和内容的上传可重试，上传不同内容时请换用新键。列桶、列对象、分片上传和预签名 URL 不在当前接口范围内。使用自定义反向代理时须保留客户端请求的 `Host` 和 `/s3` 路径。Nginx 可用 `proxy_set_header Host $http_host;` 保留 `Host`。

## 外部配额接口

设置 `QUOTA_INTEGRATION_TOKEN` 后启用 `POST /api/integrations/quota`。它使用独立集成凭据，与个人令牌分开。

请求头为 `Authorization: Bearer 集成凭据`，JSON 示例：

```json
{
  "eventId": "allocation-2026-001",
  "userId": "目标用户的 UUID",
  "quotaBytes": 5368709120,
  "tier": "创作额度",
  "reason": "管理员授权的外部额度分配"
}
```

`quotaBytes` 为目标**总额度**，不是增量。`eventId` 必须标识唯一的分配事件，相同事件重试返回第一次结果，避免重复执行。新额度不能低于已用与预留空间之和。代码扩展点见 `server/quota.ts` 的 `QuotaProvisioner`。

## 验证

```sh
npm test
npm run typecheck
npm run build
python3 tests/production.test.py
bash tests/install.test.sh
shellcheck install.sh tests/install.test.sh
npx playwright install chromium
npm run test:e2e
```

后端测试使用临时数据库和本地对象目录，模拟 S3、WebDAV、Telegram、Cap 和极验服务，覆盖并发配额、失败恢复、权限、审批、凭据、数据库迁移、反馈工单和防刷规则。浏览器测试分别运行桌面和手机流程，自动启动独立临时站点，验证生产构建并检查浏览器错误、横向溢出和 11px 基础字号。

部署脚本测试使用临时 Git 仓库与模拟 Docker，验证密钥保留、完整备份、更新失败恢复和互斥锁。GitHub Actions 另外运行 Node.js 22/24、桌面与手机浏览器，并使用真实 Docker Compose 验证生产容器、持久数据卷和备份流程。

浏览器测试账号只存在于临时站点，默认不生成截图。测试报告位于 `playwright-report/`；如需截图，可设置 `CAPTURE_SCREENSHOTS=1`，截图保存至 `artifacts/`。

如果机器已有可用的 Chromium，可通过 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/chromium npm run test:e2e` 指定浏览器，省去重复下载。

## 项目结构

```text
src/             React 页面、组件和样式
server/          Hono API、SQLite、配额、存储和初始化
shared/          前后端共享类型
public/samples/  官网示例图片
tests/           后端测试与浏览器测试启动器
e2e/             Playwright 用户及管理员流程
deploy/          Caddy HTTPS 配置
install.sh       Docker 安装、更新、备份与管理员初始化
scripts/         第三方许可声明生成与检查
```
