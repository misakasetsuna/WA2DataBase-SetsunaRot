/**
 * 4-Tab「雪菜总控制台」单页 UI（Step 4E：6 大分组 30+ 项全功能热调设置 + 额度可视化进度条卡片）：
 * 零前端构建工具、移动端优先、浅/深双色护眼。
 */
export function renderDiaryHtmlPage(): string {
  const defaultModelOpts = `
    <option value="gemini-4-neon-medium">Gemini 4 Neon (Medium)</option>
    <option value="gemini-4-neon-low">Gemini 4 Neon (Low)</option>
    <option value="gemini-4-neon-high">Gemini 4 Neon (High)</option>
    <option value="gemini-4-hydrogen-medium">Gemini 4 Hydrogen (Medium)</option>
    <option value="gemini-4-hydrogen-low">Gemini 4 Hydrogen (Low)</option>
    <option value="gemini-4-hydrogen-high">Gemini 4 Hydrogen (High)</option>
  `;

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>雪菜总控制台 · Setsuna Console</title>
  <style>
    :root {
      --bg: #faf7f4; --card: #ffffff; --text: #2c2523; --muted: #7c6f6a;
      --border: #ebe2dc; --accent: #b85d6f; --ok: #2e8b57; --warn: #d97706; --err: #c93b3b;
      --badge-global: #475569; --badge-private: #b85d6f; --badge-rp: #7c3aed; --badge-group: #0284c7; --badge-adv: #64748b;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #171516; --card: #221f21; --text: #eee6e3; --muted: #a69994;
        --border: #363033; --accent: #e08294; --ok: #4ade80; --warn: #fbbf24; --err: #f87171;
        --badge-global: #94a3b8; --badge-private: #f472b6; --badge-rp: #a78bfa; --badge-group: #38bdf8; --badge-adv: #94a3b8;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif;
      background: var(--bg); color: var(--text); line-height: 1.65;
    }
    .wrap { max-width: 820px; margin: 0 auto; padding: 12px 14px 72px; }
    .status-bar {
      display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; align-items: center;
      padding: 10px 14px; border-radius: 12px; background: var(--card); border: 1px solid var(--border);
      font-size: 13px; margin-bottom: 12px;
    }
    .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; background: var(--muted); }
    .dot.ok { background: var(--ok); }
    .dot.err { background: var(--err); }
    .tabs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 12px; }
    .tab-btn {
      border: 1px solid var(--border); background: var(--card); color: var(--muted);
      padding: 9px 6px; border-radius: 10px; font-size: 13px; cursor: pointer; font-weight: 500;
    }
    .tab-btn.active { background: var(--accent); color: #fff; border-color: var(--accent); }
    .card {
      background: var(--card); border: 1px solid var(--border); border-radius: 14px;
      padding: 14px 16px; margin-bottom: 12px;
    }
    .card-hd { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
    .card-hd h3 { margin: 0; font-size: 15px; }
    .badge {
      display: inline-block; font-size: 11px; padding: 2px 8px; border-radius: 999px;
      color: #fff; font-weight: 600; white-space: nowrap;
    }
    .badge.global { background: var(--badge-global); }
    .badge.private { background: var(--badge-private); }
    .badge.rp { background: var(--badge-rp); }
    .badge.group { background: var(--badge-group); }
    .badge.adv { background: var(--badge-adv); }
    .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 12px; }
    .field label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 4px; }
    .hint { font-size: 11.5px; color: var(--muted); margin-top: 4px; line-height: 1.45; }
    input[type=text], input[type=number], input[type=password], input[type=month], select, textarea {
      width: 100%; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border);
      background: var(--bg); color: var(--text); font-size: 14px; font-family: inherit;
    }
    textarea { min-height: 68px; resize: vertical; }
    .btn {
      border: 1px solid var(--border); background: var(--card); color: var(--text);
      padding: 7px 12px; border-radius: 8px; font-size: 13px; cursor: pointer; text-decoration: none;
    }
    .btn.primary { background: var(--accent); color: #fff; border-color: var(--accent); }
    .btn.danger { color: var(--err); border-color: var(--err); }
    .diary-item, .list-item { padding: 10px 0; border-bottom: 1px solid var(--border); }
    .diary-item:last-child, .list-item:last-child { border-bottom: none; }
    .diary-item { cursor: pointer; }
    .tag {
      display: inline-block; font-size: 11px; padding: 2px 7px; border-radius: 999px;
      background: var(--bg); border: 1px solid var(--border); color: var(--muted); margin-left: 6px;
    }
    .tag.nightmare { color: var(--err); border-color: var(--err); }
    .content-md { white-space: pre-wrap; font-size: 15px; }
    .sticker-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 10px; }
    .sticker-tile {
      border: 1px solid var(--border); border-radius: 10px; padding: 8px; text-align: center; background: var(--bg);
    }
    .sticker-tile img { width: 84px; height: 84px; object-fit: contain; border-radius: 6px; }
    .toast { font-size: 13px; color: var(--ok); }
    pre.out {
      background: var(--bg); border: 1px solid var(--border); border-radius: 8px;
      padding: 10px; font-size: 12px; white-space: pre-wrap; overflow-x: auto;
    }
    details.fold-card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 12px 16px; margin-bottom: 12px; }
    details.fold-card > summary { cursor: pointer; font-weight: 600; font-size: 15px; display: flex; align-items: center; justify-content: space-between; list-style: none; }
    details.fold-card[open] > summary { margin-bottom: 12px; }
    details { margin-top: 8px; }
    summary { cursor: pointer; color: var(--muted); font-size: 13px; }
    .q-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px; margin-top: 10px; }
    .q-card { border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; background: var(--bg); }
    .q-top { display: flex; justify-content: space-between; align-items: baseline; font-size: 13px; margin-bottom: 6px; }
    .q-bar-bg { height: 10px; border-radius: 999px; background: var(--border); overflow: hidden; }
    .q-bar-fill { height: 100%; border-radius: 999px; transition: width .25s ease; }
    .q-bar-fill.green { background: var(--ok); }
    .q-bar-fill.amber { background: var(--warn); }
    .q-bar-fill.red { background: var(--err); }
    .q-meta { font-size: 11.5px; color: var(--muted); margin-top: 5px; }
    .hidden { display: none; }
  </style>
</head>
<body>
  <div class="wrap">
    <div id="loginBox" class="card">
      <h2 style="margin-top:0">雪菜总控制台 · 雪菜的日记</h2>
      <p style="color:var(--muted);font-size:13px">请输入访问口令以进入控制台（90 天免登，连续 5 次错误锁定 15 分钟）。</p>
      <form id="loginForm" class="row" onsubmit="doLogin(event)" autocomplete="on">
        <input type="text" name="username" value="setsuna-owner" autocomplete="username" class="hidden" aria-hidden="true" tabindex="-1" />
        <input id="pwd" name="password" type="password" placeholder="访问口令" style="max-width:260px" autocomplete="current-password" required />
        <button type="submit" class="btn primary">进入</button>
      </form>
      <p id="loginErr" style="color:var(--err);font-size:13px"></p>
    </div>

    <div id="appBox" class="hidden">
      <div class="status-bar" id="statusBar">加载状态中…</div>

      <div class="tabs">
        <button class="tab-btn active" data-tab="diary" onclick="switchTab('diary')">1. 日记</button>
        <button class="tab-btn" data-tab="settings" onclick="switchTab('settings')">2. 运行设置</button>
        <button class="tab-btn" data-tab="assets" onclick="switchTab('assets')">3. 表情/提醒/记忆</button>
        <button class="tab-btn" data-tab="audit" onclick="switchTab('audit')">4. 状态与审计</button>
      </div>

      <!-- Tab 1: 日记 -->
      <section id="tab-diary">
        <div class="card row" style="justify-content:space-between">
          <div class="row">
            <input id="monthPicker" type="month" style="width:auto" onchange="loadDiaryList()" />
            <button class="btn" onclick="loadDiaryList()">刷新</button>
          </div>
          <div class="row">
            <a class="btn" href="/api/v1/diaries/export?format=zip">下载全量 .zip</a>
            <a class="btn" href="/api/v1/backup/latest">下载今日全量记忆备份</a>
          </div>
        </div>
        <div id="listCard" class="card"></div>
        <div id="readerCard" class="card hidden"></div>
      </section>

      <!-- Tab 2: 运行设置（6 大分组 30+ 项全功能热调） -->
      <section id="tab-settings" class="hidden">
        <div class="card row" style="justify-content:space-between">
          <span style="font-size:13px;color:var(--muted)">纯功能热调中心（绝不暴露密钥，保存后即时生效、不断开 QQ 连接）</span>
          <div class="row">
            <button class="btn primary" onclick="saveSettings()">保存并热生效</button>
            <span class="toast settingsToast"></span>
          </div>
        </div>

        <!-- 分组 1：主大脑引擎与全局基础 -->
        <div class="card">
          <div class="card-hd">
            <h3>分组 1 · 主大脑引擎与全局基础</h3>
            <div class="row">
              <button class="btn" style="padding:4px 10px;font-size:12px" onclick="loadAgyModels(true)">刷新主大脑模型列表</button>
              <span class="badge global">全局</span>
            </div>
          </div>
          <div id="agyModelsMeta" class="hint" style="margin-top:-6px;margin-bottom:10px">支持从下拉候选选择，也可直接手动输入任意主大脑模型 ID。</div>
          <datalist id="agyModelList">${defaultModelOpts}</datalist>
          <div class="field" style="margin-bottom:12px">
            <label>主大脑运行引擎</label>
            <select id="s_agy_provider" onchange="onPrimaryProviderChange()">
              <option value="agy_cli">Antigravity 订阅 CLI（支持连续会话复用与额度查询）</option>
              <option value="openai_compat">自定义 OpenAI 兼容 API（无状态 HTTP，摆脱 CLI 绑定）</option>
            </select>
            <div class="hint">切到自定义 OpenAI 兼容 API 后，私聊、群聊、日记与定时提醒将全部无缝改走下方 API，故障仍自动触发副手兜底。</div>
          </div>
          <div id="primaryApiBox" class="hidden" style="border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:12px;background:var(--bg)">
            <div style="font-weight:600;font-size:13px;margin-bottom:8px">主大脑自定义 OpenAI 兼容 API（单向写 Key，永不回传明文）</div>
            <div class="grid2">
              <div class="field"><label>主大脑 Base URL</label><input id="s_agy_base_url" type="text" placeholder="https://openrouter.ai/api/v1 或 https://generativelanguage.googleapis.com/v1beta/openai" /></div>
              <div class="field"><label>主大脑 API Key（单向写入）</label><input id="s_agy_api_key" type="password" autocomplete="new-password" placeholder="留空保持不变" /><div id="s_agy_key_hint" class="hint">未加载</div></div>
            </div>
            <div class="row" style="margin-top:8px">
              <button class="btn" onclick="testCustomApi('primary')">测试主大脑 API</button>
              <span id="testPrimaryOut" class="toast"></span>
            </div>
          </div>
          <div class="grid2">
            <div class="field"><label>Owner 私聊 RP 主大脑模型</label><input id="s_agy_model" type="text" list="agyModelList" placeholder="如 gemini-4-neon-medium" /><div class="hint">你和雪菜一对一私聊时使用的主模型，支持自由输入新模型 ID。</div></div>
            <div class="field"><label>每日伪日记模型</label><input id="s_diary_model" type="text" list="agyModelList" placeholder="如 gemini-4-neon-medium" /><div class="hint">晚安或凌晨生成雪菜第一人称日记时使用的模型。</div></div>
            <div class="field"><label>白名单群聊 RP 模型</label><input id="s_group_model" type="text" list="agyModelList" placeholder="如 gemini-4-hydrogen-medium" /><div class="hint">群聊被唤醒时使用的模型，推荐兼顾速度与额度的轻量模型。</div></div>
            <div class="field"><label>单次主大脑超时（秒）</label><input id="s_print_timeout" type="number" min="30" max="120" /><div class="hint">30–120 秒，默认 60。超时会自动切副手 API 顶替不卡死。</div></div>
            <div class="field"><label>订阅低额度预警阈值（%）</label><input id="s_low_quota_pct" type="number" min="1" max="50" /><div class="hint">1–50%，默认 10。查询订阅额度低于该值时触发预警提示。</div></div>
            <div class="field"><label>图片/表情包识图总开关</label><select id="s_vision_enabled"><option value="true">开启</option><option value="false">关闭</option></select><div class="hint">关闭后收到图片不再调视觉模型，直接按未加载兜底。</div></div>
            <div class="field"><label>QQ 中转断联告警（分钟）</label><input id="s_offline_min" type="number" min="1" max="60" /><div class="hint">1–60 分钟，默认 5。国内协议端掉线超此时长顶部状态条标红。</div></div>
          </div>
        </div>

        <!-- 分组 2：私聊专属与人设微调 -->
        <div class="card">
          <div class="card-hd"><h3>分组 2 · 私聊专属与人设微调</h3><span class="badge private">仅私聊</span></div>
          <div class="grid2">
            <div class="field"><label>长周期连续会话 KV 复用</label><select id="s_reuse_enabled"><option value="true">开启</option><option value="false">关闭</option></select><div class="hint">开启后同一天断续私聊复用同一个 agy 会话，情绪更连贯更省额。</div></div>
            <div class="field"><label>最长跨时段复用（分钟）</label><input id="s_gap_min" type="number" min="10" max="10080" /><div class="hint">10–10080 分钟（最长 7 天），默认 360（6 小时）。超时自动开新会话。</div></div>
            <div class="field"><label>同会话满轮压缩换档阈值</label><input id="s_max_turns" type="number" min="5" max="200" /><div class="hint">5–200 轮，默认 25。聊满后自动压出事件卡并刷新干净上下文。</div></div>
            <div class="field"><label>私聊禁称“春希”硬拦网</label><select id="s_forbid_haruki"><option value="true">开启（推荐）</option><option value="false">关闭</option></select><div class="hint">仅作用于私聊，防止雪菜漏嘴把你叫成“春希/北原”。</div></div>
            <div class="field"><label>私聊专属称呼（≤20字）</label><input id="s_custom_nick" type="text" maxlength="20" placeholder="留空默认称“你”" /><div class="hint">填写后雪菜会在私聊里自然地用这个称呼叫你。</div></div>
            <div class="field"><label>私聊受控联网总开关</label><select id="s_web_search"><option value="true">开启</option><option value="false">关闭</option></select><div class="hint">仅限私聊，允许雪菜帮你查天气/新闻等实时信息。</div></div>
            <div class="field"><label>私聊定时提醒总开关</label><select id="s_reminders_en"><option value="true">开启</option><option value="false">关闭</option></select><div class="hint">仅限私聊，允许你直接对雪菜说“明天八点提醒我”。</div></div>
            <div class="field"><label>私聊自动读网页开关</label><select id="s_url_reader_en"><option value="true">开启</option><option value="false">关闭</option></select><div class="hint">仅私聊生效：发网页链接给雪菜时自动读取内容（支持动态页面）。</div></div>
            <div class="field"><label>私聊 Bangumi 追番管理</label><select id="s_bangumi_en"><option value="true">开启</option><option value="false">关闭</option></select><div class="hint">仅私聊生效：允许雪菜帮你标记 Bangumi 追番进度、收藏、打分与短评。</div></div>
            <div class="field"><label>相处默契自动进化</label><select id="s_evo_en"><option value="true">开启</option><option value="false">关闭</option></select><div class="hint">仅私聊生效：每周复盘提炼你们的相处默契/共同梗/雷点（绝不改底层主设定）。</div></div>
            <div class="field"><label>默契进化写入模式</label><select id="s_evo_mode"><option value="auto">自动生效（auto）</option><option value="review">人工审批（review）</option></select><div class="hint">auto 自动更新非置顶条目；review 写入待审批区由你勾选生效。</div></div>
          </div>
          <div class="field" style="margin-top:10px">
            <label>私聊人设附加微调指令（≤300字）</label>
            <textarea id="s_private_extra" maxlength="300" placeholder="例如：最近天气冷，聊天时多关心我有没有穿暖和。"></textarea>
            <div class="hint">实时热注入私聊人设底座末尾，立刻生效，无需改代码。</div>
          </div>
        </div>

        <!-- 分组 3：表达节奏、表情与噩梦 -->
        <div class="card">
          <div class="card-hd"><h3>分组 3 · 表达节奏、表情与噩梦</h3><span class="badge rp">私聊+群聊 RP</span></div>
          <div class="grid2">
            <div class="field"><label>连发防抖等待（ms）</label><input id="s_debounce_ms" type="number" min="500" max="15000" /><div class="hint">500–15000 毫秒，默认 4000。连发多条短句会合并成一轮再回。</div></div>
            <div class="field"><label>最长强制封窗（ms）</label><input id="s_max_wait_ms" type="number" min="2000" max="30000" /><div class="hint">2000–30000 毫秒，默认 12000。一直打字超过此时间也会强制回复。</div></div>
            <div class="field"><label>情绪拟真拆句开关</label><select id="s_split_en"><option value="true">开启（多气泡）</option><option value="false">关闭（整段单条）</option></select><div class="hint">关闭后无论什么情绪都合并为单条消息发出，不拆气泡。</div></div>
            <div class="field"><label>打字停顿倍率（0–2.0）</label><input id="s_delay_scale" type="number" step="0.1" min="0" max="2" /><div class="hint">默认 1.0；填 0 表示拆句气泡秒发不等待，越大停顿越慢。</div></div>
            <div class="field"><label>QQ 原生小黄脸开关</label><select id="s_qq_face"><option value="true">开启</option><option value="false">关闭</option></select><div class="hint">控制是否允许附带 QQ 系统小黄脸表情。</div></div>
            <div class="field"><label>自定义表情包总开关</label><select id="s_st_enabled"><option value="true">开启</option><option value="false">关闭</option></select><div class="hint">控制是否从 Tab 3 表情包库里自动挑图补发。</div></div>
            <div class="field"><label>表情包触发概率（0–1）</label><input id="s_st_prob" type="number" step="0.05" min="0" max="1" /><div class="hint">默认 0.2（20%）。仅在情绪标签匹配且非沉重语境下生效。</div></div>
            <div class="field"><label>噩梦概率 rel=0（闲聊）</label><input id="s_nm0" type="number" step="0.01" min="0" max="1" /><div class="hint">默认 0.05（5%）。无关日常闲聊极低概率闪现噩梦碎片。</div></div>
            <div class="field"><label>噩梦概率 rel=1（微触及）</label><input id="s_nm1" type="number" step="0.01" min="0" max="1" /><div class="hint">默认 0.15（15%）。聊到雪/机场/过往伤痛时的概率。</div></div>
            <div class="field"><label>噩梦概率 rel=2（强相关）</label><input id="s_nm2" type="number" step="0.01" min="0" max="1" /><div class="hint">默认 0.60（60%）；直接追问噩梦时始终 100% 放行。</div></div>
          </div>
        </div>

        <!-- 分组 4：记忆、检索与上下文预算（默认折叠） -->
        <details class="fold-card">
          <summary><span>分组 4 · 记忆、检索与上下文预算（点击展开）</span><span class="badge adv">进阶</span></summary>
          <div class="grid2">
            <div class="field"><label>单轮净输入 Token 上限</label><input id="s_max_tokens" type="number" min="3000" max="12000" /><div class="hint">3000–12000，默认 8000。超出时按优先级自动裁切防爆额度。</div></div>
            <div class="field"><label>私聊原文窗口轮数</label><input id="s_win_turns" type="number" min="6" max="20" /><div class="hint">6–20 轮，默认 12。保留最近多少轮一字不差的原文对话。</div></div>
            <div class="field"><label>粘性槽默认保留轮数</label><input id="s_sticky_turns" type="number" min="3" max="10" /><div class="hint">3–10 轮，默认 5。命中的设定卡与原著场景保持几轮不断片。</div></div>
            <div class="field"><label>世界书 Token 预算</label><input id="s_lb_budget" type="number" min="200" max="800" /><div class="hint">200–800，默认 450。单轮注入原作原子世界书卡片的字数上限。</div></div>
            <div class="field"><label>每轮注入原著场景条数</label><input id="s_scene_topk" type="number" min="1" max="4" /><div class="hint">1–4 条，默认 2。越高回忆越细，但消耗 Token 也越多。</div></div>
            <div class="field"><label>向量语义检索开关</label><select id="s_vec_en"><option value="true">开启（混合检索）</option><option value="false">关闭（纯 FTS5）</option></select><div class="hint">关闭后完全走本地 SQLite FTS5 关键词召回，零 Embedding 消耗。</div></div>
          </div>
        </details>

        <!-- 分组 5：每日雪菜伪日记（默认折叠） -->
        <details class="fold-card">
          <summary><span>分组 5 · 每日雪菜伪日记（点击展开）</span><span class="badge private">仅私聊</span></summary>
          <div class="grid2">
            <div class="field"><label>晚安意图自动写日记</label><select id="s_diary_gn"><option value="true">开启</option><option value="false">关闭</option></select><div class="hint">和雪菜道晚安且聊满最低轮数时，自动生成今日日记。</div></div>
            <div class="field"><label>凌晨兜底结算小时（北京时间）</label><input id="s_diary_hour" type="number" min="0" max="23" /><div class="hint">0–23，默认 4（凌晨 04:00）。未道晚安时自动补写或追加补记。</div></div>
            <div class="field"><label>当日最少聊满几轮才写</label><input id="s_diary_min" type="number" min="1" max="20" /><div class="hint">1–20 轮，默认 3。互动太少时跳过生成，避免流水账。</div></div>
            <div class="field"><label>晚安后补聊几轮追加【深夜补记】</label><input id="s_diary_app" type="number" min="1" max="20" /><div class="hint">1–20 轮，默认 4。在原文末尾追加，绝不覆盖旧日记。</div></div>
            <div class="field"><label>附带「雪菜小记」</label><select id="s_diary_note"><option value="true">开启（推荐）</option><option value="false">关闭（仅留我的草稿）</option></select><div class="hint">仅私聊日记生效：是否在我的日记草稿末尾附一段雪菜视角小记。</div></div>
          </div>
        </details>

        <!-- 分组 6：白名单群聊精细控制 -->
        <div class="card">
          <div class="card-hd"><h3>分组 6 · 白名单群聊精细控制</h3><span class="badge group">仅群聊</span></div>
          <div class="grid2">
            <div class="field"><label>Phase 4 群聊总开关</label><select id="s_p4_enabled"><option value="false">关闭（仅私聊）</option><option value="true">开启白名单群聊</option></select><div class="hint">总闸门；关闭时所有群聊消息 0 检索、0 调模型、完全静默。</div></div>
            <div class="field"><label>白名单群号（逗号分隔）</label><input id="s_p4_groups" type="text" placeholder="如 12345678,87654321" /><div class="hint">只响应列表里的群号；群聊与私聊记忆 100% 物理隔离。</div></div>
            <div class="field"><label>群聊每日 agy 上限（次）</label><input id="s_p4_limit" type="number" min="0" max="5000" /><div class="hint">0–5000，默认 50。超限自动无缝降级 DeepSeek，绝不烧私聊额度。</div></div>
            <div class="field"><label>群 RP 唤醒前缀（逗号分隔）</label><input id="s_p4_prefixes" type="text" placeholder="/rp ,#雪菜 " /><div class="hint">除 @机器人 与引用回复外，群友可用这些前缀显式唤醒雪菜。</div></div>
            <div class="field"><label>群聊 /wa2 考据开关</label><select id="s_p4_qa"><option value="true">开启</option><option value="false">关闭</option></select><div class="hint">允许白名单群友用 /wa2 查白学考据（强制走 DeepSeek，0 agy 消耗）。</div></div>
            <div class="field"><label>群聊自定义表情包开关</label><select id="s_p4_st"><option value="true">开启</option><option value="false">关闭</option></select><div class="hint">独立控制群聊 RP 回复是否补发自定义表情包。</div></div>
            <div class="field"><label>群聊噩梦碎片开关</label><select id="s_p4_nm"><option value="true">开启</option><option value="false">关闭</option></select><div class="hint">独立控制群聊中是否可能触发 L2 噩梦碎片。</div></div>
            <div class="field"><label>单群 RP 冷却（秒）</label><input id="s_p4_rpcd" type="number" min="0" max="120" /><div class="hint">0–120 秒，默认 8。冷却期内再次唤醒静默防刷屏。</div></div>
            <div class="field"><label>单人 /wa2 考据冷却（秒）</label><input id="s_p4_qacd" type="number" min="0" max="120" /><div class="hint">0–120 秒，默认 15。防止单个群友连续刷屏考据。</div></div>
            <div class="field"><label>群聊读取前情条数</label><input id="s_p4_ctx" type="number" min="5" max="40" /><div class="hint">5–40 条，默认 20。被唤醒时参考本群最近几条普通聊天记录。</div></div>
          </div>
          <div class="field" style="margin-top:10px">
            <label>群聊人设附加微调指令（≤300字）</label>
            <textarea id="s_group_extra" maxlength="300" placeholder="例如：在群里保持轻松幽默的公共雪菜口吻，多和群友开玩笑。"></textarea>
            <div class="hint">仅注入群聊人设，与私聊人设完全分开。</div>
          </div>
        </div>

        <!-- 分组 7：副手与识图自定义 API（OpenAI 兼容，默认折叠） -->
        <details class="fold-card">
          <summary><span>分组 7 · 副手与识图自定义 API（点击展开）</span><span class="badge adv">OpenAI 兼容</span></summary>
          <div class="hint" style="margin-bottom:10px">支持将副手模型（意图路由 / 记忆压缩 / 网页阅读 / 群考据 / agy 兜底）和识图模型热切换为任意 OpenAI 兼容服务。API Key 仅单向写入，服务端绝不回传明文，留空保存则维持现有 Key 不变。</div>
          <div style="font-weight:600;font-size:13px;margin:6px 0 8px">副手模型（Router / 兜底 / 记忆）</div>
          <div class="grid2">
            <div class="field"><label>副手 Base URL</label><input id="s_router_base_url" type="text" placeholder="https://api.deepseek.com/v1" /></div>
            <div class="field"><label>副手 Model</label><input id="s_router_model" type="text" placeholder="deepseek-chat" /></div>
            <div class="field"><label>副手超时（ms）</label><input id="s_router_timeout_ms" type="number" min="3000" max="60000" /></div>
            <div class="field"><label>副手 API Key（单向写入）</label><input id="s_router_api_key" type="password" autocomplete="new-password" placeholder="留空保持不变" /><div id="s_router_key_hint" class="hint">未加载</div></div>
          </div>
          <div class="row" style="margin:8px 0 14px">
            <button class="btn" onclick="testCustomApi('router')">测试副手 API</button>
            <span id="testRouterOut" class="toast"></span>
          </div>
          <div style="font-weight:600;font-size:13px;margin:6px 0 8px;padding-top:10px;border-top:1px solid var(--border)">识图模型（Vision）</div>
          <div class="grid2">
            <div class="field"><label>识图 Base URL</label><input id="s_vision_base_url" type="text" placeholder="https://api.siliconflow.cn/v1" /></div>
            <div class="field"><label>识图 Model</label><input id="s_vision_model" type="text" placeholder="Qwen/Qwen2.5-VL-72B-Instruct" /></div>
            <div class="field"><label>识图超时（ms）</label><input id="s_vision_timeout_ms" type="number" min="3000" max="60000" /></div>
            <div class="field"><label>识图 API Key（单向写入）</label><input id="s_vision_api_key" type="password" autocomplete="new-password" placeholder="留空保持不变" /><div id="s_vision_key_hint" class="hint">未加载</div></div>
          </div>
          <div class="row" style="margin-top:8px">
            <button class="btn" onclick="testCustomApi('vision')">测试识图 API</button>
            <span id="testVisionOut" class="toast"></span>
          </div>
        </details>

        <div class="card row" style="justify-content:space-between">
          <button class="btn primary" onclick="saveSettings()">保存全部设置并热生效</button>
          <span class="toast settingsToast"></span>
        </div>
      </section>

      <!-- Tab 3: 表情包 / 提醒 / 记忆 -->
      <section id="tab-assets" class="hidden">
        <div class="card">
          <div class="card-hd"><h3>表情包库（文件名即标签，如 害羞_脸红.png）</h3><span class="badge rp">RP 专属</span></div>
          <div class="grid2" style="margin-bottom:10px">
            <div class="field"><label>选择图片（≤5MB）</label><input id="stFile" type="file" accept=".png,.jpg,.jpeg,.gif,.webp" /></div>
            <div class="field"><label>自定义标签文件名（漏写后缀会自动补全）</label><input id="stName" type="text" placeholder="如 害羞_微笑（自动补 .png）" /></div>
          </div>
          <button class="btn primary" onclick="uploadSticker()">上传表情包</button>
          <span id="stToast" class="toast" style="margin-left:8px"></span>
          <div id="stickerGrid" class="sticker-grid" style="margin-top:12px"></div>
        </div>

        <div class="card">
          <div class="card-hd"><h3>北京时间定时提醒</h3><span class="badge private">仅私聊</span></div>
          <div class="grid2" style="margin-bottom:10px">
            <div class="field"><label>提醒内容</label><input id="rmContent" type="text" placeholder="喝热水 / 交周报" /></div>
            <div class="field"><label>时间表达式</label><input id="rmTime" type="text" placeholder="明天 08:30 / 30分钟后 / 每天 09:00" /></div>
          </div>
          <button class="btn primary" onclick="addReminder()">添加提醒</button>
          <div id="reminderList" style="margin-top:10px"></div>
        </div>

        <div class="card">
          <div class="card-hd"><h3>雪菜记住的个人偏好事实 & 近期事件卡</h3><span class="badge private">仅私聊</span></div>
          <div id="factsList"></div>
          <details><summary>近期事件卡（最近 30 条）</summary><div id="cardsList"></div></details>
        </div>

        <div class="card">
          <div class="card-hd"><h3>相处默契自进化（<span id="evoCount">0 / 15</span> 条生效，置顶锁定不可自动改）</h3><span class="badge private">仅私聊</span></div>
          <div class="row" style="margin-bottom:8px">
            <button class="btn primary" onclick="runEvolutionNow()">立即复盘</button>
            <span id="evoToast" class="toast"></span>
          </div>
          <div id="evoList"></div>
        </div>
      </section>

      <!-- Tab 4: 状态与审计 -->
      <section id="tab-audit" class="hidden">
        <div class="card">
          <div class="card-hd"><h3>快捷运维动作与订阅额度监控</h3><span class="badge global">全局</span></div>
          <div class="row">
            <button class="btn primary" onclick="queryAgyUsage()">查询订阅额度</button>
            <button class="btn" onclick="runAction('/api/v1/actions/diary-now')">立即写今日日记</button>
            <button class="btn" onclick="runAction('/api/v1/actions/reset-session')">压缩并刷新会话</button>
            <button class="btn" onclick="runAction('/api/v1/actions/backup-now')">立即执行在线热备</button>
          </div>
          <div id="quotaCardsBox" class="hidden"></div>
          <pre id="actionOut" class="out hidden"></pre>
        </div>

        <div class="card">
          <div class="row" style="justify-content:space-between">
            <h3 style="margin:0">最近 20 轮对话审计账单</h3>
            <button class="btn" onclick="loadAudit()">刷新</button>
          </div>
          <div id="auditList" style="margin-top:10px"></div>
        </div>

        <details class="fold-card" ontoggle="if(this.open){loadPromptTraces();loadPromptTemplates();}">
          <summary><span>提示词透视（实时调用记录 / 静态模板总览）</span><span class="badge adv">Prompt Inspector</span></summary>
          <div class="row" style="justify-content:space-between;margin-bottom:10px">
            <div class="row">
              <button class="btn primary" id="piBtnTraces" onclick="switchPromptView('traces')">实时调用记录</button>
              <button class="btn" id="piBtnTemplates" onclick="switchPromptView('templates')">静态模板总览</button>
            </div>
            <div class="row" id="piFilterRow">
              <select id="piChannel" style="width:auto" onchange="loadPromptTraces()">
                <option value="all">全部通道</option>
                <option value="primary">主大脑</option>
                <option value="router">副手</option>
                <option value="vision">识图</option>
              </select>
              <button class="btn" onclick="loadPromptTraces()">刷新</button>
            </div>
          </div>
          <div id="piTracesBox"></div>
          <div id="piTemplatesBox" class="hidden"></div>
        </details>
      </section>
    </div>
  </div>

  <script>
    async function api(url, opts) {
      const res = await fetch(url, Object.assign({ credentials: 'same-origin' }, opts));
      if (res.status === 401) {
        document.getElementById('loginBox').classList.remove('hidden');
        document.getElementById('appBox').classList.add('hidden');
        throw new Error('unauthorized');
      }
      return res;
    }
    async function doLogin(ev) {
      if (ev && ev.preventDefault) ev.preventDefault();
      const password = document.getElementById('pwd').value;
      const res = await fetch('/api/v1/auth/login', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password }), credentials: 'same-origin'
      });
      if (!res.ok) {
        document.getElementById('loginErr').textContent = res.status === 429 ? '尝试次数过多，已锁定 15 分钟' : '口令不正确';
        return;
      }
      document.getElementById('loginErr').textContent = '';
      await boot();
    }
    function switchTab(name) {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
      ['diary','settings','assets','audit'].forEach(t => {
        document.getElementById('tab-' + t).classList.toggle('hidden', t !== name);
      });
      if (name === 'settings') { loadSettings(); loadAgyModels(false); }
      if (name === 'assets') { loadStickers(); loadReminders(); loadMemory(); loadEvolution(); }
      if (name === 'audit') loadAudit();
    }
    async function boot() {
      try {
        const hRes = await api('/api/v1/health');
        const h = await hRes.json();
        document.getElementById('loginBox').classList.add('hidden');
        document.getElementById('appBox').classList.remove('hidden');
        const wsConnected = h.transport.connectedClients > 0;
        const qqOffline = h.transport.qqOfflineAlert === true;
        let dotCls = 'err';
        let qqLabel = 'QQ 中转离线';
        if (wsConnected && !qqOffline) {
          dotCls = 'ok';
          qqLabel = 'QQ 正常在线';
        } else if (wsConnected && qqOffline) {
          dotCls = 'err';
          qqLabel = '中转在线 · 但 QQ 已掉线（请重启手机 LLBot）';
        }
        document.getElementById('statusBar').innerHTML =
          '<span><span class="dot ' + dotCls + '"></span>' + qqLabel + '</span>' +
          '<span style="color:var(--muted)">内存 ' + h.memory.rssMb + ' MB · 会话 ' + (h.agy.sessionTurns || 0) + '/' + (h.agy.maxReuseTurns || 25) + ' 轮 · 粘性槽 ' + h.stickySlotsCount + '</span>';
        const now = new Date();
        const ym = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
        const mp = document.getElementById('monthPicker');
        if (!mp.value) mp.value = ym;
        await loadDiaryList();
      } catch (_) {}
    }
    async function loadDiaryList() {
      const ym = document.getElementById('monthPicker').value;
      const res = await api('/api/v1/diaries' + (ym ? '?month=' + encodeURIComponent(ym) : ''));
      const data = await res.json();
      const box = document.getElementById('listCard');
      if (!data.items || data.items.length === 0) {
        box.innerHTML = '<div style="color:var(--muted)">本月暂无日记记录。</div>';
        return;
      }
      box.innerHTML = data.items.map(it =>
        '<div class="diary-item" onclick="openDiary(\\'' + it.logic_date + '\\')">' +
          '<div><strong>' + it.logic_date + '</strong> · ' + it.title +
          '<span class="tag">' + it.mood_tag + '</span>' +
          (it.has_nightmare ? '<span class="tag nightmare">噩梦微澜</span>' : '') + '</div>' +
          '<div style="color:var(--muted);font-size:13px;margin-top:4px">' + it.preview + '</div>' +
        '</div>'
      ).join('');
    }
    let currentDiaryDate = '';
    let currentDiaryMd = '';
    function extractPureDiaryDraft(md) {
      let text = String(md || '').replace(/\\r\\n/g, '\\n');
      text = text.replace(/^\\s*#[^\\n]*\\n+/, '');
      const sepIdx = text.search(/\\n---[ \\t]*(?:\\n|$)/);
      if (sepIdx !== -1) text = text.slice(0, sepIdx);
      return text.trim();
    }
    function setDiaryToast(msg, ok) {
      const el = document.getElementById('diaryToast');
      if (!el) return;
      el.style.color = ok ? 'var(--ok)' : 'var(--err)';
      el.textContent = msg;
    }
    async function openDiary(date) {
      const res = await api('/api/v1/diaries/' + encodeURIComponent(date));
      const d = await res.json();
      currentDiaryDate = d.diary.logic_date;
      currentDiaryMd = d.diary.content_md || '';
      const cardsHtml = (d.memory_cards || []).map(c => '<li>' + c.summary + '</li>').join('') || '<li>无</li>';
      const reader = document.getElementById('readerCard');
      reader.classList.remove('hidden');
      reader.innerHTML =
        '<div class="row" style="justify-content:space-between;margin-bottom:10px">' +
          '<strong>' + d.diary.title + '</strong>' +
          '<div class="row">' +
            '<button class="btn primary" onclick="copyPureDiary()">一键复制纯正文</button>' +
            '<button class="btn" onclick="toggleDiaryEdit(true)">编辑日记</button>' +
            '<a class="btn" href="/api/v1/diaries/export?date=' + encodeURIComponent(date) + '&format=md">下载单篇 .md</a>' +
          '</div>' +
        '</div>' +
        '<div id="diaryToast" class="toast" style="margin-bottom:8px"></div>' +
        '<div id="diaryViewBox" class="content-md"></div>' +
        '<div id="diaryEditBox" class="hidden">' +
          '<textarea id="diaryEditArea" style="min-height:280px;line-height:1.65"></textarea>' +
          '<div class="row" style="margin-top:8px">' +
            '<button class="btn primary" onclick="saveDiaryEdit()">保存修改</button>' +
            '<button class="btn" onclick="toggleDiaryEdit(false)">取消</button>' +
          '</div>' +
        '</div>' +
        '<details><summary>当日互动事件卡回顾（' + (d.memory_cards || []).length + ' 条）</summary><ul>' + cardsHtml + '</ul></details>';
      document.getElementById('diaryViewBox').textContent = currentDiaryMd;
    }
    async function copyPureDiary() {
      const pure = extractPureDiaryDraft(currentDiaryMd);
      if (!pure) { setDiaryToast('当前没有可复制的正文内容', false); return; }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(pure);
        } else {
          const ta = document.createElement('textarea');
          ta.value = pure;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
        }
        setDiaryToast('已复制纯正文草稿（' + pure.length + ' 字），可直接粘贴进 Diarium', true);
      } catch (_) {
        setDiaryToast('复制失败，请手动选中正文复制', false);
      }
    }
    function toggleDiaryEdit(editing) {
      const viewBox = document.getElementById('diaryViewBox');
      const editBox = document.getElementById('diaryEditBox');
      const area = document.getElementById('diaryEditArea');
      if (!viewBox || !editBox || !area) return;
      if (editing) {
        area.value = currentDiaryMd;
        viewBox.classList.add('hidden');
        editBox.classList.remove('hidden');
        setDiaryToast('', true);
      } else {
        editBox.classList.add('hidden');
        viewBox.classList.remove('hidden');
      }
    }
    async function saveDiaryEdit() {
      const area = document.getElementById('diaryEditArea');
      if (!area || !currentDiaryDate) return;
      const content_md = area.value;
      const res = await api('/api/v1/diaries/' + encodeURIComponent(currentDiaryDate), {
        method: 'PUT', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content_md })
      });
      if (res.ok) {
        const data = await res.json();
        currentDiaryMd = data.diary.content_md;
        document.getElementById('diaryViewBox').textContent = currentDiaryMd;
        toggleDiaryEdit(false);
        setDiaryToast('已保存修改并原子同步 .md 文件', true);
        loadDiaryList();
      } else {
        let errMsg = '保存失败';
        try { const d = await res.json(); if (d && d.error) errMsg = '保存失败：' + d.error; } catch (_) {}
        setDiaryToast(errMsg, false);
      }
    }
    function setToast(msg, ok) {
      document.querySelectorAll('.settingsToast').forEach(el => {
        el.style.color = ok ? 'var(--ok)' : 'var(--err)';
        el.textContent = msg;
      });
    }
    function escAttr(str) {
      return String(str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    function onPrimaryProviderChange() {
      const p = document.getElementById('s_agy_provider').value;
      const box = document.getElementById('primaryApiBox');
      if (box) box.classList.toggle('hidden', p !== 'openai_compat');
    }
    async function loadAgyModels(forceRefresh) {
      const meta = document.getElementById('agyModelsMeta');
      if (meta && forceRefresh) meta.textContent = '正在从服务端拉取最新主大脑可用模型列表…';
      try {
        const res = await api('/api/v1/models/primary' + (forceRefresh ? '?refresh=1' : ''));
        if (!res.ok) return;
        const data = await res.json();
        const models = Array.isArray(data.models) ? data.models : [];
        const dl = document.getElementById('agyModelList');
        if (dl) {
          dl.innerHTML = models.map(m =>
            '<option value="' + escAttr(m.id) + '">' + escAttr(m.label || m.id) + '</option>'
          ).join('');
        }
        if (meta) {
          const eng = data.provider === 'openai_compat' ? 'OpenAI 兼容 API' : 'Antigravity CLI';
          meta.textContent = '[' + eng + '] 已加载 ' + models.length + ' 个可用模型' +
            (data.fallback ? '（兜底/空清单）' : (data.cached ? '（缓存）' : '（实时拉取）')) +
            '，可直接下拉选择或手输任意新模型 ID。';
        }
      } catch (_) {
        if (meta) meta.textContent = '模型列表拉取失败，仍可直接手输任意模型 ID。';
      }
    }
    async function testCustomApi(target) {
      const isPrimary = target === 'primary';
      const isRouter = target === 'router';
      const out = document.getElementById(isPrimary ? 'testPrimaryOut' : (isRouter ? 'testRouterOut' : 'testVisionOut'));
      const base_url = document.getElementById(isPrimary ? 's_agy_base_url' : (isRouter ? 's_router_base_url' : 's_vision_base_url')).value.trim();
      const model = document.getElementById(isPrimary ? 's_agy_model' : (isRouter ? 's_router_model' : 's_vision_model')).value.trim();
      const api_key = document.getElementById(isPrimary ? 's_agy_api_key' : (isRouter ? 's_router_api_key' : 's_vision_api_key')).value.trim();
      if (out) { out.style.color = 'var(--muted)'; out.textContent = '正在测试连通性…'; }
      try {
        const body = { target, base_url, model };
        if (api_key) body.api_key = api_key;
        const res = await api('/api/v1/actions/test-custom-api', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
        });
        const d = await res.json();
        if (out) {
          out.style.color = d.ok ? 'var(--ok)' : 'var(--err)';
          out.textContent = d.ok
            ? ('连通成功 · HTTP ' + d.status + ' · ' + d.latency_ms + 'ms · ' + (d.reply_preview || 'OK'))
            : ('连通失败 · ' + (d.error || ('HTTP ' + d.status)) + '（' + (d.latency_ms || 0) + 'ms）');
        }
      } catch (e) {
        if (out) { out.style.color = 'var(--err)'; out.textContent = '请求异常：' + String(e); }
      }
    }
    async function loadSettings() {
      const res = await api('/api/v1/settings');
      const s = (await res.json()).settings;
      document.getElementById('s_agy_provider').value = s.agy.provider || 'agy_cli';
      document.getElementById('s_agy_base_url').value = s.agy.api_base_url || '';
      const pkEl = document.getElementById('s_agy_api_key');
      pkEl.value = '';
      pkEl.placeholder = s.agy.api_key_configured
        ? ('已配置 ' + (s.agy.api_key_masked || '***') + '，留空保持不变')
        : '未配置，输入后单向写入';
      document.getElementById('s_agy_key_hint').textContent = s.agy.api_key_configured
        ? ('当前状态：已配置（' + (s.agy.api_key_masked || '***') + ' · 环境变量 ' + (s.agy.api_key_env || '') + '）')
        : ('当前状态：未配置（环境变量 ' + (s.agy.api_key_env || '') + '）');
      onPrimaryProviderChange();
      document.getElementById('s_agy_model').value = s.agy.model;
      document.getElementById('s_diary_model').value = s.agy.diary_model;
      document.getElementById('s_group_model').value = s.agy.group_model;
      document.getElementById('s_print_timeout').value = s.agy.print_timeout_sec;
      document.getElementById('s_low_quota_pct').value = s.agy.low_quota_alert_percent;
      document.getElementById('s_vision_enabled').value = String(s.vision.enabled);
      document.getElementById('s_offline_min').value = s.alerts.edge_offline_minutes;
      document.getElementById('s_reuse_enabled').value = String(s.agy.session_reuse_enabled);
      document.getElementById('s_gap_min').value = s.agy.max_reuse_gap_minutes;
      document.getElementById('s_max_turns').value = s.agy.max_reuse_turns;
      document.getElementById('s_forbid_haruki').value = String(s.postcheck.forbid_haruki_in_private);
      document.getElementById('s_custom_nick').value = s.persona.custom_nickname || '';
      document.getElementById('s_private_extra').value = s.persona.private_extra_prompt || '';
      document.getElementById('s_evo_en').value = String(s.persona.evolution_enabled !== false);
      document.getElementById('s_evo_mode').value = s.persona.evolution_mode === 'review' ? 'review' : 'auto';
      document.getElementById('s_web_search').value = String(s.owner_tools.web_search_enabled);
      document.getElementById('s_reminders_en').value = String(s.owner_tools.reminders_enabled);
      document.getElementById('s_url_reader_en').value = String(s.owner_tools.url_reader_enabled);
      document.getElementById('s_bangumi_en').value = String(s.owner_tools.bangumi_enabled !== false);
      document.getElementById('s_debounce_ms').value = s.debounce.window_ms;
      document.getElementById('s_max_wait_ms').value = s.debounce.max_wait_ms;
      document.getElementById('s_split_en').value = String(s.delivery.split_enabled);
      document.getElementById('s_delay_scale').value = s.delivery.delay_scale;
      document.getElementById('s_qq_face').value = String(s.delivery.qq_face_enabled);
      document.getElementById('s_st_enabled').value = String(s.stickers.enabled);
      document.getElementById('s_st_prob').value = s.stickers.probability;
      document.getElementById('s_nm0').value = s.nightmare.prob_rel0;
      document.getElementById('s_nm1').value = s.nightmare.prob_rel1;
      document.getElementById('s_nm2').value = s.nightmare.prob_rel2;
      document.getElementById('s_max_tokens').value = s.prompt.max_tokens;
      document.getElementById('s_win_turns').value = s.prompt.recent_window_turns;
      document.getElementById('s_sticky_turns').value = s.sticky.default_turns;
      document.getElementById('s_lb_budget').value = s.retrieval.lorebook_budget_tokens;
      document.getElementById('s_scene_topk').value = s.retrieval.scene_top_k;
      document.getElementById('s_vec_en').value = String(s.retrieval.vector_enabled);
      document.getElementById('s_diary_gn').value = String(s.diary.auto_goodnight_enabled);
      document.getElementById('s_diary_hour').value = s.diary.fallback_hour_cst;
      document.getElementById('s_diary_min').value = s.diary.min_turns_to_write;
      document.getElementById('s_diary_app').value = s.diary.min_turns_to_append;
      document.getElementById('s_diary_note').value = String(s.diary.include_setsuna_note !== false);
      document.getElementById('s_p4_enabled').value = String(s.phase4.enabled);
      document.getElementById('s_p4_groups').value = (s.phase4.whitelist_groups || []).join(',');
      document.getElementById('s_p4_limit').value = s.phase4.group_daily_agy_limit;
      document.getElementById('s_p4_prefixes').value = (s.phase4.wake_prefixes || []).join(',');
      document.getElementById('s_group_extra').value = s.persona.group_extra_prompt || '';
      document.getElementById('s_p4_qa').value = String(s.phase4.group_qa_enabled);
      document.getElementById('s_p4_st').value = String(s.phase4.group_stickers_enabled);
      document.getElementById('s_p4_nm').value = String(s.phase4.group_nightmare_enabled);
      document.getElementById('s_p4_rpcd').value = s.phase4.group_rp_cooldown_sec;
      document.getElementById('s_p4_qacd').value = s.phase4.group_qa_cooldown_sec;
      document.getElementById('s_p4_ctx').value = s.phase4.group_context_messages;
      if (s.router) {
        document.getElementById('s_router_base_url').value = s.router.base_url || '';
        document.getElementById('s_router_model').value = s.router.model || '';
        document.getElementById('s_router_timeout_ms').value = s.router.timeout_ms || 12000;
        const rkEl = document.getElementById('s_router_api_key');
        rkEl.value = '';
        rkEl.placeholder = s.router.api_key_configured
          ? ('已配置 ' + (s.router.api_key_masked || '***') + '，留空保持不变')
          : '未配置，输入后单向写入';
        document.getElementById('s_router_key_hint').textContent = s.router.api_key_configured
          ? ('当前状态：已配置（' + (s.router.api_key_masked || '***') + ' · 环境变量 ' + (s.router.api_key_env || '') + '）')
          : ('当前状态：未配置（环境变量 ' + (s.router.api_key_env || '') + '）');
      }
      if (s.vision) {
        document.getElementById('s_vision_base_url').value = s.vision.base_url || '';
        document.getElementById('s_vision_model').value = s.vision.model || '';
        document.getElementById('s_vision_timeout_ms').value = s.vision.timeout_ms || 15000;
        const vkEl = document.getElementById('s_vision_api_key');
        vkEl.value = '';
        vkEl.placeholder = s.vision.api_key_configured
          ? ('已配置 ' + (s.vision.api_key_masked || '***') + '，留空保持不变')
          : '未配置，输入后单向写入';
        document.getElementById('s_vision_key_hint').textContent = s.vision.api_key_configured
          ? ('当前状态：已配置（' + (s.vision.api_key_masked || '***') + ' · 环境变量 ' + (s.vision.api_key_env || '') + '）')
          : ('当前状态：未配置（环境变量 ' + (s.vision.api_key_env || '') + '）');
      }
    }
    async function saveSettings() {
      const groupsRaw = document.getElementById('s_p4_groups').value.split(',').map(x => x.trim()).filter(Boolean);
      const prefixesRaw = document.getElementById('s_p4_prefixes').value.split(',').filter(x => x.trim().length > 0);
      const payload = {
        agy: {
          provider: document.getElementById('s_agy_provider').value,
          api_base_url: document.getElementById('s_agy_base_url').value.trim(),
          model: document.getElementById('s_agy_model').value,
          diary_model: document.getElementById('s_diary_model').value,
          group_model: document.getElementById('s_group_model').value,
          print_timeout_sec: Number(document.getElementById('s_print_timeout').value),
          low_quota_alert_percent: Number(document.getElementById('s_low_quota_pct').value),
          session_reuse_enabled: document.getElementById('s_reuse_enabled').value === 'true',
          max_reuse_gap_minutes: Number(document.getElementById('s_gap_min').value),
          max_reuse_turns: Number(document.getElementById('s_max_turns').value)
        },
        vision: {
          enabled: document.getElementById('s_vision_enabled').value === 'true',
          base_url: document.getElementById('s_vision_base_url').value.trim(),
          model: document.getElementById('s_vision_model').value.trim(),
          timeout_ms: Number(document.getElementById('s_vision_timeout_ms').value)
        },
        router: {
          base_url: document.getElementById('s_router_base_url').value.trim(),
          model: document.getElementById('s_router_model').value.trim(),
          timeout_ms: Number(document.getElementById('s_router_timeout_ms').value)
        },
        alerts: { edge_offline_minutes: Number(document.getElementById('s_offline_min').value) },
        postcheck: { forbid_haruki_in_private: document.getElementById('s_forbid_haruki').value === 'true' },
        persona: {
          custom_nickname: document.getElementById('s_custom_nick').value,
          private_extra_prompt: document.getElementById('s_private_extra').value,
          group_extra_prompt: document.getElementById('s_group_extra').value,
          evolution_enabled: document.getElementById('s_evo_en').value === 'true',
          evolution_mode: document.getElementById('s_evo_mode').value
        },
        owner_tools: {
          web_search_enabled: document.getElementById('s_web_search').value === 'true',
          reminders_enabled: document.getElementById('s_reminders_en').value === 'true',
          url_reader_enabled: document.getElementById('s_url_reader_en').value === 'true',
          bangumi_enabled: document.getElementById('s_bangumi_en').value === 'true'
        },
        debounce: {
          window_ms: Number(document.getElementById('s_debounce_ms').value),
          max_wait_ms: Number(document.getElementById('s_max_wait_ms').value)
        },
        delivery: {
          split_enabled: document.getElementById('s_split_en').value === 'true',
          delay_scale: Number(document.getElementById('s_delay_scale').value),
          qq_face_enabled: document.getElementById('s_qq_face').value === 'true'
        },
        stickers: {
          enabled: document.getElementById('s_st_enabled').value === 'true',
          probability: Number(document.getElementById('s_st_prob').value)
        },
        nightmare: {
          prob_rel0: Number(document.getElementById('s_nm0').value),
          prob_rel1: Number(document.getElementById('s_nm1').value),
          prob_rel2: Number(document.getElementById('s_nm2').value)
        },
        prompt: {
          max_tokens: Number(document.getElementById('s_max_tokens').value),
          recent_window_turns: Number(document.getElementById('s_win_turns').value)
        },
        sticky: { default_turns: Number(document.getElementById('s_sticky_turns').value) },
        retrieval: {
          lorebook_budget_tokens: Number(document.getElementById('s_lb_budget').value),
          scene_top_k: Number(document.getElementById('s_scene_topk').value),
          vector_enabled: document.getElementById('s_vec_en').value === 'true'
        },
        diary: {
          auto_goodnight_enabled: document.getElementById('s_diary_gn').value === 'true',
          fallback_hour_cst: Number(document.getElementById('s_diary_hour').value),
          min_turns_to_write: Number(document.getElementById('s_diary_min').value),
          min_turns_to_append: Number(document.getElementById('s_diary_app').value),
          include_setsuna_note: document.getElementById('s_diary_note').value === 'true'
        },
        phase4: {
          enabled: document.getElementById('s_p4_enabled').value === 'true',
          whitelist_groups: groupsRaw,
          group_daily_agy_limit: Number(document.getElementById('s_p4_limit').value),
          wake_prefixes: prefixesRaw,
          group_qa_enabled: document.getElementById('s_p4_qa').value === 'true',
          group_stickers_enabled: document.getElementById('s_p4_st').value === 'true',
          group_nightmare_enabled: document.getElementById('s_p4_nm').value === 'true',
          group_rp_cooldown_sec: Number(document.getElementById('s_p4_rpcd').value),
          group_qa_cooldown_sec: Number(document.getElementById('s_p4_qacd').value),
          group_context_messages: Number(document.getElementById('s_p4_ctx').value)
        }
      };
      const primaryKey = document.getElementById('s_agy_api_key').value.trim();
      if (primaryKey) payload.agy.api_key = primaryKey;
      const routerKey = document.getElementById('s_router_api_key').value.trim();
      if (routerKey) payload.router.api_key = routerKey;
      const visionKey = document.getElementById('s_vision_api_key').value.trim();
      if (visionKey) payload.vision.api_key = visionKey;
      const res = await api('/api/v1/settings', {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload)
      });
      setToast(res.ok ? '已保存并热生效（未中断 QQ 连接）' : '保存失败', res.ok);
      if (res.ok) {
        document.getElementById('s_agy_api_key').value = '';
        document.getElementById('s_router_api_key').value = '';
        document.getElementById('s_vision_api_key').value = '';
        await loadSettings();
        await loadAgyModels(false);
      }
    }
    async function loadStickers() {
      const res = await api('/api/v1/stickers');
      const items = (await res.json()).items || [];
      const grid = document.getElementById('stickerGrid');
      grid.innerHTML = items.length ? items.map(s =>
        '<div class="sticker-tile"><img src="' + s.previewUrl + '" alt="" />' +
        '<div style="font-size:11px;word-break:break-all;margin:4px 0">' + s.filename + '</div>' +
        '<button class="btn danger" style="padding:3px 8px;font-size:11px" onclick="delSticker(\\'' + encodeURIComponent(s.filename) + '\\')">删除</button></div>'
      ).join('') : '<div style="color:var(--muted);font-size:13px">暂无表情包。</div>';
    }
    async function uploadSticker() {
      const fileInput = document.getElementById('stFile');
      const nameInput = document.getElementById('stName');
      const toast = document.getElementById('stToast');
      const file = fileInput.files[0];
      if (!file) { toast.textContent = '请先选择图片文件'; return; }
      let customName = nameInput.value.trim() || file.name;
      if (!/\\.(png|jpg|jpeg|gif|webp)$/i.test(customName)) {
        const extMatch = file.name.match(/\\.(png|jpg|jpeg|gif|webp)$/i);
        if (extMatch) customName = customName + extMatch[0].toLowerCase();
      }
      const reader = new FileReader();
      reader.onload = async () => {
        const res = await api('/api/v1/stickers', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ filename: customName, content_base64: String(reader.result) })
        });
        if (res.ok) {
          toast.style.color = 'var(--ok)';
          toast.textContent = '上传成功：' + customName;
          nameInput.value = '';
          fileInput.value = '';
          loadStickers();
        } else {
          let errMsg = '上传失败';
          try { const d = await res.json(); if (d && d.error) errMsg = '上传失败：' + d.error; } catch (_) {}
          toast.style.color = 'var(--err)';
          toast.textContent = errMsg;
        }
      };
      reader.readAsDataURL(file);
    }
    async function delSticker(encName) { await api('/api/v1/stickers/' + encName, { method: 'DELETE' }); loadStickers(); }
    async function loadReminders() {
      const res = await api('/api/v1/reminders');
      const items = (await res.json()).items || [];
      document.getElementById('reminderList').innerHTML = items.length ? items.map(r =>
        '<div class="list-item row" style="justify-content:space-between"><span>#' + r.reminder_id + ' [' + r.status + '] ' + r.content + ' · ' + r.trigger_at_utc + '</span>' +
        (r.status === 'pending' ? '<button class="btn danger" onclick="delReminder(' + r.reminder_id + ')">取消</button>' : '') + '</div>'
      ).join('') : '<div style="color:var(--muted);font-size:13px">暂无提醒。</div>';
    }
    async function addReminder() {
      const content = document.getElementById('rmContent').value.trim();
      const time_expr = document.getElementById('rmTime').value.trim();
      const res = await api('/api/v1/reminders', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content, time_expr })
      });
      if (res.ok) { document.getElementById('rmContent').value = ''; document.getElementById('rmTime').value = ''; loadReminders(); }
    }
    async function delReminder(id) { await api('/api/v1/reminders/' + id, { method: 'DELETE' }); loadReminders(); }
    async function loadMemory() {
      const res = await api('/api/v1/memory');
      const data = await res.json();
      document.getElementById('factsList').innerHTML = (data.facts || []).map(f =>
        '<div class="list-item row" style="justify-content:space-between"><span>[' + f.category + '] ' + f.fact_text + '</span>' +
        '<button class="btn danger" onclick="delFact(' + f.fact_id + ')">删除</button></div>'
      ).join('') || '<div style="color:var(--muted);font-size:13px">暂无个人偏好事实。</div>';
      document.getElementById('cardsList').innerHTML = (data.cards || []).map(c =>
        '<div class="list-item row" style="justify-content:space-between"><span>(' + c.logic_date + ') ' + c.summary + '</span>' +
        '<button class="btn danger" onclick="delCard(' + c.card_id + ')">删除</button></div>'
      ).join('') || '<div style="color:var(--muted);font-size:13px">暂无事件卡。</div>';
    }
    async function delFact(id) { await api('/api/v1/memory/facts/' + id, { method: 'DELETE' }); loadMemory(); }
    async function delCard(id) { await api('/api/v1/memory/cards/' + id, { method: 'DELETE' }); loadMemory(); }
    async function loadEvolution() {
      const res = await api('/api/v1/persona/evolution');
      const data = await res.json();
      const items = data.items || [];
      const activeCnt = items.filter(n => n.status === 'active').length;
      const maxActive = data.max_active || 15;
      const cntEl = document.getElementById('evoCount');
      if (cntEl) cntEl.textContent = activeCnt + ' / ' + maxActive;
      document.getElementById('evoList').innerHTML = items.length ? items.map(n =>
        '<div class="list-item row" style="justify-content:space-between">' +
          '<span>[' + n.category + '] ' + n.content.replace(/</g, '&lt;') +
          ' <span class="tag">' + (n.status === 'pending' ? '待审批' : '生效中') + '</span>' +
          (n.pinned ? '<span class="tag">置顶</span>' : '') + '</span>' +
          '<div class="row">' +
            (n.status === 'pending' ? '<button class="btn primary" onclick="approveEvo(' + n.note_id + ')">通过</button>' : '') +
            '<button class="btn" onclick="togglePinEvo(' + n.note_id + ',' + (n.pinned ? 'false' : 'true') + ')">' + (n.pinned ? '取消置顶' : '置顶') + '</button>' +
            '<button class="btn danger" onclick="delEvo(' + n.note_id + ')">删除</button>' +
          '</div></div>'
      ).join('') : '<div style="color:var(--muted);font-size:13px">暂无相处默契条目。</div>';
    }
    async function runEvolutionNow() {
      const t = document.getElementById('evoToast');
      t.textContent = '复盘中…';
      const res = await api('/api/v1/persona/evolution/run', { method: 'POST' });
      const d = await res.json();
      t.textContent = d.evolved ? ('复盘完成：新增 ' + d.added + '，更新 ' + d.updated) : ('已跳过：' + (d.reason || '无变化'));
      loadEvolution();
    }
    async function approveEvo(id) {
      await api('/api/v1/persona/evolution/' + id, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'active' }) });
      loadEvolution();
    }
    async function togglePinEvo(id, pinned) {
      await api('/api/v1/persona/evolution/' + id, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pinned }) });
      loadEvolution();
    }
    async function delEvo(id) { await api('/api/v1/persona/evolution/' + id, { method: 'DELETE' }); loadEvolution(); }
    function barColor(pct) { return pct > 40 ? 'green' : (pct >= 15 ? 'amber' : 'red'); }
    async function queryAgyUsage() {
      const box = document.getElementById('quotaCardsBox');
      box.classList.remove('hidden');
      box.innerHTML = '<div style="margin-top:10px;color:var(--muted);font-size:13px">正在查询 agy 实时额度…</div>';
      const res = await api('/api/v1/actions/agy-usage', { method: 'POST' });
      const data = await res.json();
      const cards = (data.quotas || []).map(q => {
        const cls = barColor(q.remainingPercent);
        const resetTxt = q.resetAtBeijing ? (q.resetAtBeijing + '（' + q.resetCountdown + '）') : '满额 / 未消耗';
        return '<div class="q-card">' +
          '<div class="q-top"><strong>' + q.modelGroup + ' · ' + q.windowLabel.replace(' Limit Remaining','') + '</strong><strong>' + q.remainingPercent + '%</strong></div>' +
          '<div class="q-bar-bg"><div class="q-bar-fill ' + cls + '" style="width:' + Math.min(100, Math.max(0, q.remainingPercent)) + '%"></div></div>' +
          '<div class="q-meta">重置时间：' + resetTxt + '</div>' +
        '</div>';
      });
      if (data.groupDailyAgy) {
        const g = data.groupDailyAgy;
        const remPct = g.limit > 0 ? Math.max(0, Math.round(((g.limit - g.used) / g.limit) * 100)) : 0;
        cards.push(
          '<div class="q-card">' +
            '<div class="q-top"><strong>今日白名单群聊 agy 配额（' + g.logicDate + '）</strong><strong>' + g.used + ' / ' + g.limit + ' 次</strong></div>' +
            '<div class="q-bar-bg"><div class="q-bar-fill ' + barColor(remPct) + '" style="width:' + remPct + '%"></div></div>' +
            '<div class="q-meta">剩余 ' + Math.max(0, g.limit - g.used) + ' 次（超限自动切换 DeepSeek）</div>' +
          '</div>'
        );
      }
      box.innerHTML =
        (data.lowQuotaWarning ? '<div style="margin-top:10px;color:var(--err);font-size:13px">' + data.lowQuotaWarning + '</div>' : '') +
        '<div class="q-grid">' + cards.join('') + '</div>' +
        '<details><summary>查看原始输出</summary><pre class="out">' + String(data.rawOutput || '').replace(/</g, '&lt;') + '</pre></details>';
      boot();
    }
    async function runAction(url) {
      const out = document.getElementById('actionOut');
      out.classList.remove('hidden');
      out.textContent = '执行中…';
      const res = await api(url, { method: 'POST' });
      out.textContent = JSON.stringify(await res.json(), null, 2);
      boot();
    }
    async function loadAudit() {
      const res = await api('/api/v1/audit?limit=20');
      const items = (await res.json()).items || [];
      document.getElementById('auditList').innerHTML = items.length ? items.map(it => {
        const p = it.payload || {};
        const head = '#' + it.log_id + ' · ' + (it.createdAtBeijing || '-') + ' · ' + it.scope + ' · ' + (p.agy?.model || '-') + ' · ' + (p.agy?.duration_ms ?? '-') + 'ms · tokens=' + (p.tokens?.total_full ?? '-');
        return '<details><summary>' + head + '</summary><pre class="out">' + JSON.stringify(p, null, 2).replace(/</g, '&lt;') + '</pre></details>';
      }).join('') : '<div style="color:var(--muted);font-size:13px">暂无审计记录。</div>';
    }
    function switchPromptView(view) {
      const isTraces = view === 'traces';
      document.getElementById('piTracesBox').classList.toggle('hidden', !isTraces);
      document.getElementById('piTemplatesBox').classList.toggle('hidden', isTraces);
      document.getElementById('piFilterRow').classList.toggle('hidden', !isTraces);
      document.getElementById('piBtnTraces').classList.toggle('primary', isTraces);
      document.getElementById('piBtnTemplates').classList.toggle('primary', !isTraces);
      if (isTraces) loadPromptTraces(); else loadPromptTemplates();
    }
    async function loadPromptTraces() {
      const ch = document.getElementById('piChannel')?.value || 'all';
      const box = document.getElementById('piTracesBox');
      if (!box) return;
      const res = await api('/api/v1/prompts/traces?channel=' + encodeURIComponent(ch) + '&limit=30');
      const data = await res.json();
      const items = data.items || [];
      box.innerHTML = items.length ? items.map(it =>
        '<details ontoggle="if(this.open)loadTraceDetail(' + it.trace_id + ')">' +
          '<summary>#' + it.trace_id + ' [' + it.channel + '/' + it.task_type + '] · ' + (it.createdAtBeijing || it.created_at) + ' · ' + (it.model || '-') + ' · ' + it.duration_ms + 'ms · ' + (it.ok ? 'OK' : 'ERR') + '</summary>' +
          '<div id="traceDetail_' + it.trace_id + '" style="margin-top:6px;font-size:12px;color:var(--muted)">点击加载完整提示词…</div>' +
        '</details>'
      ).join('') : '<div style="color:var(--muted);font-size:13px">暂无实时调用记录。</div>';
    }
    async function loadTraceDetail(id) {
      const el = document.getElementById('traceDetail_' + id);
      if (!el || el.dataset.loaded === '1') return;
      const res = await api('/api/v1/prompts/traces/' + id);
      const t = (await res.json()).trace;
      if (!t) return;
      el.dataset.loaded = '1';
      el.innerHTML =
        (t.system_prompt ? '<div><strong>System Prompt</strong></div><pre class="out">' + escAttr(t.system_prompt) + '</pre>' : '') +
        '<div><strong>User Prompt</strong></div><pre class="out">' + escAttr(t.user_prompt || '') + '</pre>' +
        '<div><strong>AI 回复' + (t.ok ? '' : '（失败：' + escAttr(t.error_text || '') + '）') + '</strong></div><pre class="out">' + escAttr(t.response_text || '') + '</pre>';
    }
    async function loadPromptTemplates() {
      const box = document.getElementById('piTemplatesBox');
      if (!box) return;
      const res = await api('/api/v1/prompts/templates');
      const items = (await res.json()).items || [];
      box.innerHTML = items.map(t =>
        '<details><summary>[' + escAttr(t.channel) + '] ' + escAttr(t.title) + '</summary>' +
          '<div class="hint" style="margin:6px 0">' + escAttr(t.description) + '</div>' +
          '<pre class="out">' + escAttr(t.content) + '</pre>' +
        '</details>'
      ).join('');
    }
    boot();
  </script>
</body>
</html>`;
}
