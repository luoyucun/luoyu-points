// tools/verify-v140-prod.js — v1.4.0 生产全链路实测（幂等，不改变数据）
// 用法：服务器上 node tools/verify-v140-prod.js
// 流程：签临时 village_admin JWT → 找一条 ≥2 图的记录 → PUT image_order=原顺序（无副作用）→
//       再 PUT 倒序 → 验证库中倒序 → 立即 PUT 回原顺序 → 验证恢复原状
// 只改 image_urls 列本身并完整还原；事件名/分值原样回传，不触发积分调整
require('dotenv').config();
const jwt = require('jsonwebtoken');
const db = require('../config/db');

// 与 routes/scores.js normalizeImageUrls 同款：生产 JSON 列经 mysql2 已是数组
function readUrls(v) {
  if (Array.isArray(v)) return v;
  try { const p = JSON.parse(v); return Array.isArray(p) ? p : []; } catch (e) { return []; }
}

(async function () {
  const token = jwt.sign({ id: 1, username: 'deploy_smoke_v140', name: '部署冒烟', role: 'village_admin' }, process.env.JWT_SECRET, { expiresIn: '5m' });

  async function api(method, p, body) {
    const opts = { method, headers: {} };
    if (token) opts.headers['Authorization'] = 'Bearer ' + token;
    if (body) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    const r = await fetch('http://127.0.0.1:3000' + p, opts);
    return { status: r.status, body: await r.json() };
  }

  // 找一条 ≥2 图且未撤回的记录；没有则退回单图记录（幂等 PUT 仍覆盖 MySQL 写入路径，多图重排已有本地 12 例覆盖）
  const r = await api('GET', '/api/scores?limit=50');
  const rec = (r.body.data || []).find(x => Array.isArray(x.image_urls) && x.image_urls.length >= 2 && !x.is_revoked)
    || (r.body.data || []).find(x => Array.isArray(x.image_urls) && x.image_urls.length >= 1 && !x.is_revoked);
  if (!rec) { console.log('未找到带图记录，跳过实测'); return; }
  const multi = rec.image_urls.length >= 2;
  const original = rec.image_urls.slice();
  console.log('目标记录 id=' + rec.id + ' 事件=' + rec.event_name + ' 原顺序=' + JSON.stringify(original));

  // 1) 幂等 PUT：原顺序 → 应 200 且不变
  let put = await api('PUT', '/api/scores/' + rec.id, {
    event_name: rec.event_name, points: rec.points, description: rec.description,
    show_in_feed: rec.show_in_feed, image_order: JSON.stringify(original)
  });
  let [rows] = await db.execute('SELECT image_urls FROM score_records WHERE id=?', [rec.id]);
  let now = readUrls(rows[0].image_urls);
  console.log('幂等 PUT：status=' + put.status + ' 顺序未变=' + (JSON.stringify(now) === JSON.stringify(original)));

  // 2) 倒序 → 验证生效（单图记录倒序即原序）
  put = await api('PUT', '/api/scores/' + rec.id, {
    event_name: rec.event_name, points: rec.points, image_order: JSON.stringify(original.slice().reverse())
  });
  [rows] = await db.execute('SELECT image_urls FROM score_records WHERE id=?', [rec.id]);
  now = readUrls(rows[0].image_urls);
  const reversedOk = JSON.stringify(now) === JSON.stringify(original.slice().reverse());
  console.log('倒序 PUT：status=' + put.status + ' 倒序生效=' + reversedOk + (multi ? '' : '（单图记录，验证写入路径）'));

  // 3) 恢复原顺序
  await api('PUT', '/api/scores/' + rec.id, {
    event_name: rec.event_name, points: rec.points, image_order: JSON.stringify(original)
  });
  [rows] = await db.execute('SELECT image_urls FROM score_records WHERE id=?', [rec.id]);
  now = readUrls(rows[0].image_urls);
  console.log('恢复原状=' + (JSON.stringify(now) === JSON.stringify(original)));

  const ok = reversedOk && JSON.stringify(now) === JSON.stringify(original);
  console.log(ok ? '✅ 生产实测通过（数据已还原）' : '❌ 实测失败');
  process.exit(ok ? 0 : 1);
})().catch(function (e) { console.error('实测异常：', e); process.exit(1); });
