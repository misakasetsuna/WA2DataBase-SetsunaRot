# yukisai-app (Yukisai / 雪菜 Android 客户端)

配套 `dsh-wa2-qq-rp` 的 Android 原生客户端，使用 Kotlin 与 Jetpack Compose 开发，提供雪菜 AI 对话、本地与云端双向增量同步日记、长期记忆与追番状态展示、应用锁以及服务端云端控制台配置。

## 目录结构

```text
yukisai-app/
├── app/
│   ├── build.gradle.kts        # Android 应用模块配置（compileSdk 36, minSdk 26, targetSdk 35）
│   ├── proguard-rules.pro
│   └── src/
│       ├── main/
│       │   ├── AndroidManifest.xml
│       │   ├── res/            # 应用图标、主题与 FileProvider 路径配置
│       │   └── java/com/yukisai/app/
│       │       ├── MainActivity.kt             # 4-Tab 主界面与生物识别/锁屏门控
│       │       ├── YukisaiApp.kt               # Application 入口
│       │       ├── data/
│       │       │   ├── DiaryMarkdownCodec.kt   # Markdown + YAML Frontmatter 日记解析与序列化
│       │       │   ├── DiaryModels.kt          # 数据模型与云端 API DTO
│       │       │   ├── DiaryRepository.kt      # 本地 Documents/YukisaiDiary 文件与媒体管理
│       │       │   ├── SyncRepository.kt       # 与服务端日记增量同步与冲突处理
│       │       │   ├── NetworkClient.kt        # OkHttp 客户端（支持自签证书 SHA-256 指纹校验）
│       │       │   ├── SettingsRepository.kt   # DataStore 本地设置持久化
│       │       │   ├── LocalCacheStore.kt      # 本地会话与状态缓存
│       │       │   └── LogicalDateUtils.kt     # 凌晨跨日逻辑日期工具
│       │       └── ui/
│       │           ├── chat/                   # 对话界面与图片发送
│       │           ├── diary/                  # 日记时间轴、详情编辑与图片/视频预览
│       │           ├── memory/                 # 长期记忆与 Bangumi 追番界面
│       │           ├── settings/               # 服务端配置、云端参数面板与 Prompt 检视器
│       │           ├── components/             # 灯箱、锁屏遮罩等通用组件
│       │           └── theme/                  # Compose 主题配色
│       └── test/java/com/yukisai/app/          # JVM 单元测试套件
├── gradle/wrapper/             # Gradle 9.4.1 Wrapper
├── build.gradle.kts
├── settings.gradle.kts         # 仓库配置（含国内镜像源）
├── gradle.properties
└── keystore.properties.example # Release 签名配置模板
```

## 编译与测试

### 环境要求
- JDK 17 或以上
- Android SDK（需包含 Platform 36 / Build-Tools）

### 常用命令

在项目根目录运行（Windows 下将 `./gradlew` 替换为 `gradlew.bat`）：

```powershell
# 运行全部 JVM 单元测试
./gradlew testDebugUnitTest

# 编译 Debug APK（可直接安装调试）
./gradlew assembleDebug
```

输出产物默认位于 `app/build/outputs/apk/debug/`。

### Release 签名打包说明

出于安全脱敏，本归档不包含原始发布密钥库（`.jks`）与签名密码文件（`keystore.properties`）。如需构建可安装的 Release APK：

1. 使用 `keytool` 生成你自己的签名密钥库（例如 `keystore/release.jks`）。
2. 复制 `keystore.properties.example` 为 `keystore.properties`，填入你的密钥路径、别名与密码。
3. 执行 `./gradlew assembleRelease`（未提供 `keystore.properties` 时仅会生成未签名 APK）。

## 连接服务端说明

- 代码中的默认服务端地址已脱敏为 `https://example.com:33181`。
- 安装运行后，打开 App 的「设置」页面填入你的 `dsh-wa2-qq-rp` 服务端地址与 `auth_token` 即可同步日记与对话；不连接服务端时仍可离线使用本地日记功能。
