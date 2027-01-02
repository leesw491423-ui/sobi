# core.js + page.html + native.js → sobi.js
V='1.7.0'
core=open('src/core.js').read(); page=open('src/page.html').read().rstrip(); nat=open('src/native.js').read()
assert '`' not in page and '${' not in page
open('sobi.js','w').write(f"""// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: green; icon-glyph: wallet;
//
// 소비 — 이번 주 쓸 수 있는 돈
// · 그냥 실행하면 앱 화면이 열립니다.
// · 단축어에서 알림 글을 넘겨 실행하면 화면 없이 자동 기록합니다.
// · 지출 기록은 내 iCloud Drive/Scriptable/sobi-data 에만 저장됩니다.
// · 이 파일은 자동 업데이트됩니다. 원본은 저장소의 src 폴더에 있습니다.

const APP = '소비';
const VERSION = '{V}';
const UPDATE_URL = 'https://raw.githubusercontent.com/leesw491423-ui/sobi/main/sobi.js';
const UPDATE_API = 'https://api.github.com/repos/leesw491423-ui/sobi/contents/sobi.js?ref=main';

// ───────── 계산·해석 (앱 화면과 자동 입력이 같이 쓰는 부분) ─────────
{core}
// ───────── 앱 화면 ─────────
const PAGE = String.raw`{page}`;

{nat}""")
