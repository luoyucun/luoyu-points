// tests/gallery-ui-points.test.js — 积分端画廊/拖动排序前端静态回归（v1.4.0）
// 用法：node tests/gallery-ui-points.test.js
// 说明：积分项目无前端测试框架，这里锁住关键接入点与手势/循环逻辑，防止改版弄丢入口。
const fs = require('fs');
const path = require('path');

var pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('OK   ' + name); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' — ' + extra : '')); }
}

var html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
var admin = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');

// ── 村民端 index.html ──
check('公告九宫格接入画廊（传数组+索引）', /onclick="showImgLightbox\(_curNotice\.image_urls, \$\{idx\}\)"/.test(html));
check('画廊有循环切换（末→首 / 首→末）',
  /\(idx - 1 \+ urls\.length\) % urls\.length/.test(html) && /\(idx \+ 1\) % urls\.length/.test(html));
check('画廊手势滑动（40px 阈值 + 横向优先）',
  /Math\.abs\(dx\) > 40 && Math\.abs\(dx\) > Math\.abs\(dy\)/.test(html) && /dx < 0 \? window\.lbNext\(\) : window\.lbPrev\(\)/.test(html));
check('微信适配：画廊 touchmove 横向锁定 passive:false', /\{ passive: false \}/.test(html) && /locked = Math\.abs\(dx\) > Math\.abs\(dy\)/.test(html));
check('微信适配：画廊 touch-action:pan-y', /touch-action:pan-y/.test(html));
check('微信适配：凭证滑动区横向锁定', /sdWrap\.addEventListener\('touchmove'/.test(html) && /sdWrap\.addEventListener\('touchend'/.test(html));
check('微信适配：九宫格/凭证图 draggable=false', /draggable="false"/.test(html));
check('画廊左右按钮不再在首/尾隐藏（可循环）',
  !/urls\.length>1&&idx>0\?/.test(html) && !/urls\.length>1&&idx<urls\.length-1\?/.test(html));
check('画廊空数组保护', /if \(!urls \|\| !urls\.length\) return;/.test(html));

check('积分详情凭证支持左右按钮循环', /window\._sdIdx = \(window\._sdIdx - 1 \+ window\._sdUrls\.length\) % window\._sdUrls\.length/.test(html) &&
  /window\._sdIdx = \(window\._sdIdx \+ 1\) % window\._sdUrls\.length/.test(html));
check('积分详情凭证支持手势滑动', /const sdWrap = document\.getElementById\('sdImgWrap'\)/.test(html) && /sdWrap\.addEventListener\('touchend'/.test(html));
check('详情点图进入同一画廊（带当前索引）', /window\.sdZoom = \(\) => showImgLightbox\(window\._sdUrls, window\._sdIdx\)/.test(html));

// ── 后台 admin.html ──
check('编辑弹窗有已有图片容器与计数', /id="esExisting"/.test(admin) && /id="esImgCount"/.test(admin));
check('打开编辑时按记录回填图片顺序', /esOrder = Array\.isArray\(r\.image_urls\) \? r\.image_urls\.slice\(0, 4\) : \[\]/.test(admin));
check('缩略图渲染 + 序号角标', /function renderEsImgs\(\)/.test(admin) && /class="es-no"/.test(admin));
check('拖动排序：指针事件 + 数组换位', /function bindEsDrag\(\)/.test(admin) && /esOrder\.splice\(tIdx, 0, item\)/.test(admin));
check('拖动视觉反馈样式', /\.es-img\.dragging\{/.test(admin));
check('微信适配：拖动格 touch-action:none + 防长按菜单', /\.es-img\{[^}]*touch-action:none[^}]*\-webkit\-touch\-callout:none/.test(admin));
check('微信适配：拖动锁 body 滚动防下拉收回', /document\.body\.style\.overflow = 'hidden'/.test(admin) && /document\.body\.style\.overflow = ''/.test(admin));
check('微信适配：缩略图 draggable=false + contextmenu 阻止', /draggable="false"/.test(admin) && /addEventListener\('contextmenu'/.test(admin));
check('保存时提交 image_order（按拖动后顺序）', /fd\.append\('image_order', JSON\.stringify\(esOrder\)\)/.test(admin));
check('新传图片数量按剩余额度截断', /var remain = Math\.max\(0, 4 - esOrder\.length\)/.test(admin));
check('提示文案说明可拖动排序', /拖动缩略图调整顺序/.test(admin));

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
process.exitCode = fail ? 1 : 0;
