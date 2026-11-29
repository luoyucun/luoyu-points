// tests/score-image-order.test.js — 积分记录图片排序回归（v1.4.0）
// 用法：node tests/score-image-order.test.js
// 说明：本地 SQLite（config/db 固定本地 data/luoyu_points.db，不连生产）；
//       进程内起临时 Express 挂载 routes/scores，用签名 JWT 模拟 village_admin / group_leader；
//       只清理 _test_ 前缀的村民/管理员/记录与本次上传的文件。
const fs = require('fs');
const path = require('path');
const express = require('express');
const jwt = require('jsonwebtoken');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
if (!process.env.JWT_SECRET) process.env.JWT_SECRET = 'test_secret';

// 生产防护：生产 config/db 是 MySQL 适配器（不含 better-sqlite3），本测试会写库，检测到即拒绝运行
const dbSource = fs.readFileSync(require.resolve('../config/db'), 'utf8');
if (!/better-sqlite3/.test(dbSource)) {
  console.log('检测到非 SQLite 适配器（疑似生产数据库）——本测试含写库操作，已拒绝运行。');
  process.exit(2);
}
const db = require('../config/db');

var pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('OK   ' + name); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' — ' + extra : '')); }
}

var JPEG = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46]);

(async function () {
  var app = express();
  app.use(express.json());
  app.use('/api/scores', require('../routes/scores'));
  app.use(function (err, req, res, next) {
    res.status(500).json({ code: 500, message: 'SERVER_ERR: ' + err.message });
  });
  var server = await new Promise(function (resolve) {
    var s = app.listen(0, function () { resolve(s); });
  });
  var BASE = 'http://127.0.0.1:' + server.address().port;
  var secret = process.env.JWT_SECRET;
  var adminT = jwt.sign({ id: 99001, username: '_test_admin', name: '测试村干部', role: 'village_admin' }, secret);
  var leaderT = jwt.sign({ id: 99002, username: '_test_leader', name: '测试组长', role: 'group_leader' }, secret);

  async function api(method, p, body, token) {
    var opts = { method: method, headers: {} };
    if (token) opts.headers['Authorization'] = 'Bearer ' + token;
    if (body && typeof FormData !== 'undefined' && body instanceof FormData) {
      opts.body = body;
    } else if (body) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    var r = await fetch(BASE + p, opts);
    return { status: r.status, body: await r.json() };
  }

  async function recordRow(id) {
    var [rows] = await db.execute('SELECT * FROM score_records WHERE id=?', [id]);
    var r = rows[0];
    if (r && r.image_urls) { try { r.image_urls = JSON.parse(r.image_urls); } catch (e) {} }
    return r;
  }

  // 清理上次残留
  async function cleanup() {
    var [recs] = await db.execute("SELECT id, image_urls FROM score_records WHERE event_name LIKE '_test_%'");
    for (var r of recs) {
      var urls = [];
      try { urls = JSON.parse(r.image_urls || '[]'); } catch (e) {}
      urls.forEach(function (u) {
        try { fs.unlinkSync(path.join(__dirname, '..', String(u).replace(/^\//, ''))); } catch (e) {}
      });
    }
    await db.execute("DELETE FROM score_records WHERE event_name LIKE '_test_%'");
    await db.execute("DELETE FROM villagers WHERE name LIKE '_test_%'");
    await db.execute("DELETE FROM admins WHERE username LIKE '_test_%'");
  }
  await cleanup();

  var adminId = 0, villagerId = 0, recId = 0;
  try {
    var [r1] = await db.execute(
      "INSERT INTO admins (username, password, name, role) VALUES ('_test_admin', 'x', '测试村干部', 'village_admin')"
    );
    adminId = r1.insertId;
    var [r2] = await db.execute(
      "INSERT INTO villagers (name, gender, group_no, id_last4, total_score, honor_score) VALUES ('_test_村民', '男', '测试组', '0000', 100, 100)"
    );
    villagerId = r2.insertId;
    var seed = ['/uploads/test_a.jpg', '/uploads/test_b.jpg', '/uploads/test_c.jpg'];
    var [r3] = await db.execute(
      "INSERT INTO score_records (villager_id, event_name, points, show_in_feed, description, image_urls, submitted_by, status) VALUES (?, '_test_排序记录', 10, 1, '测试', ?, ?, 'approved')",
      [villagerId, JSON.stringify(seed), adminId]
    );
    recId = r3.insertId;

    // ── 列表返回数组（编辑器回填依赖；2026-11-30 修复生产 JSON 列双重包装坏图）──
    var r = await api('GET', '/api/scores?villager_name=' + encodeURIComponent('_test_村民'), null, adminT);
    var flat = Array.isArray(r.body.data[0].image_urls) && r.body.data[0].image_urls.every(function (u) { return typeof u === 'string'; });
    check('列表返回 image_urls 扁平字符串数组', r.status === 200 && flat && r.body.data[0].image_urls.length === 3, JSON.stringify(r.body).slice(0, 200));
    r = await api('GET', '/api/scores/public?limit=50', null, null);
    var pubRow = (r.body.data || []).find(function (x) { return x.id === recId; });
    var pubFlat = pubRow && Array.isArray(pubRow.image_urls) && pubRow.image_urls.every(function (u) { return typeof u === 'string'; });
    check('公开动态同样返回扁平数组（不嵌套）', !!pubFlat, pubRow ? JSON.stringify(pubRow.image_urls).slice(0, 120) : '未找到');

    // ── 按顺序覆盖 ──
    var reversed = ['/uploads/test_c.jpg', '/uploads/test_b.jpg', '/uploads/test_a.jpg'];
    r = await api('PUT', '/api/scores/' + recId, { event_name: '_test_排序记录', points: 10, image_order: JSON.stringify(reversed) }, adminT);
    check('PUT + image_order 倒序 → 200', r.status === 200 && r.body.code === 0, JSON.stringify(r.body));
    var row = await recordRow(recId);
    check('库中顺序 = 提交顺序', JSON.stringify(row.image_urls) === JSON.stringify(reversed), JSON.stringify(row.image_urls));

    // ── 部分顺序：未列出图片保留在末尾（防丢图）──
    r = await api('PUT', '/api/scores/' + recId, { event_name: '_test_排序记录', points: 10, image_order: JSON.stringify(['/uploads/test_b.jpg']) }, adminT);
    row = await recordRow(recId);
    check('部分排序：b 提前且未丢图', JSON.stringify(row.image_urls) === JSON.stringify(['/uploads/test_b.jpg', '/uploads/test_c.jpg', '/uploads/test_a.jpg']), JSON.stringify(row.image_urls));

    // ── 注入非法 URL 被忽略 ──
    r = await api('PUT', '/api/scores/' + recId, { event_name: '_test_排序记录', points: 10, image_order: JSON.stringify(['https://evil.example/x.jpg', '/uploads/test_b.jpg']) }, adminT);
    row = await recordRow(recId);
    check('外部 URL 不能借排序注入', row.image_urls.indexOf('https://evil.example/x.jpg') < 0 && JSON.stringify(row.image_urls) === JSON.stringify(['/uploads/test_b.jpg', '/uploads/test_c.jpg', '/uploads/test_a.jpg']), JSON.stringify(row.image_urls));

    // ── 新上传图片追加到末尾 ──
    var fd = new FormData();
    fd.append('event_name', '_test_排序记录');
    fd.append('points', '10');
    fd.append('description', '测试');
    fd.append('show_in_feed', '1');
    fd.append('image_order', JSON.stringify(['/uploads/test_a.jpg', '/uploads/test_c.jpg', '/uploads/test_b.jpg']));
    fd.append('images', new Blob([JPEG], { type: 'image/jpeg' }), '_test_new.jpg');
    r = await api('PUT', '/api/scores/' + recId, fd, adminT);
    check('multipart 上传 + 排序 → 200', r.status === 200 && r.body.code === 0, JSON.stringify(r.body));
    row = await recordRow(recId);
    check('新图排在已排序图片之后', row.image_urls.length === 4 &&
      JSON.stringify(row.image_urls.slice(0, 3)) === JSON.stringify(['/uploads/test_a.jpg', '/uploads/test_c.jpg', '/uploads/test_b.jpg']) &&
      /^\/uploads\/v/.test(row.image_urls[3]), JSON.stringify(row.image_urls));
    var newAbs = path.join(__dirname, '..', String(row.image_urls[3]).replace(/^\//, ''));
    check('新上传文件已落盘', fs.existsSync(newAbs), newAbs);

    // ── 已满 4 张时继续上传被截断 ──
    var fd2 = new FormData();
    fd2.append('event_name', '_test_排序记录');
    fd2.append('points', '10');
    fd2.append('images', new Blob([JPEG], { type: 'image/jpeg' }), '_test_extra.jpg');
    r = await api('PUT', '/api/scores/' + recId, fd2, adminT);
    row = await recordRow(recId);
    check('满 4 张后新增被截断（总数仍 4）', row.image_urls.length === 4, JSON.stringify(row.image_urls));

    // ── 分值同步 ──
    r = await api('PUT', '/api/scores/' + recId, { event_name: '_test_排序记录', points: 15 }, adminT);
    var [vrows] = await db.execute('SELECT total_score, honor_score FROM villagers WHERE id=?', [villagerId]);
    check('改分值同步村民总分/荣誉分 +5', vrows[0].total_score === 105 && vrows[0].honor_score === 105, JSON.stringify(vrows[0]));

    // ── 权限 ──
    r = await api('PUT', '/api/scores/' + recId, { event_name: '_test_排序记录', points: 15 }, null);
    check('未登录编辑 → 401', r.status === 401, 'status=' + r.status);
    r = await api('PUT', '/api/scores/' + recId, { event_name: '_test_排序记录', points: 15 }, leaderT);
    check('group_leader 编辑 → 403', r.status === 403, 'status=' + r.status);
  } finally {
    await cleanup();
    await new Promise(function (resolve) { server.close(resolve); });
  }

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exitCode = fail ? 1 : 0;
})().catch(function (e) {
  console.error('测试异常：', e);
  process.exitCode = 1;
});
