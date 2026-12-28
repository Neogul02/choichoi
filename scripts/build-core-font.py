"""앱 화면 문구에 쓰는 글자만 모은 글꼴 한 개를 만든다 → app/fonts/choichoi-core.woff2

Pretendard 다이내믹 서브셋은 화면마다 8~14조각(200~365KB)을 따로 받는다. 문구 글자를 한 파일로 모아 먼저 받으면
어느 화면을 열어도 요청 한 번(약 120KB)으로 끝나고, 여기 없는 글자(이름·메뉴 일부)만 원래 조각에서 받는다.
문구를 많이 바꾼 뒤 다시 돌린다(안 돌려도 화면은 깨지지 않는다 — 새 글자가 원래 조각에서 올 뿐이다).

  pip install fonttools brotli && python3 scripts/build-core-font.py

Pretendard는 SIL OFL 1.1 — 'Pretendard'가 예약된 이름이라 고친 글꼴의 내부 이름을 바꿔 넣는다.
"""
import glob, re
from fontTools import subset
from fontTools.ttLib import TTFont

SRC = 'node_modules/pretendard/dist/public/variable/PretendardVariable.ttf'
OUT = 'app/fonts/choichoi-core.woff2'
# 소스에 없지만 데이터에 자주 나오는 글자 — 성·이름, 메뉴, 팝업 장소
EXTRA = ('김이박최정강조윤장임한오서신권황안송전홍유고문양손배백허남심노하곽성차주우구민류나진지엄채원천방공현함변염여추도소석선설마길연위표명기반왕금옥육인'
         '맹제모탁국어은편용예준수영빈율찬혁훈희경아린솔슬별빛재태건규동범상섭승식욱웅일종창철택필호환늘봄가람새여름겨울을'
         '딸샤인머스캣망고후르츠메론감귤블루베리치즈케크무화과에그산이팩쇼핑백할초코말차생크림복숭키위바나'
         '대구신세계평택서울역홍부산광주수원판교잠실롯데현더플라자')

chars = set()
for pat in ('app/**/*.ts*', 'components/**/*.ts*', 'lib/**/*.ts'):
    for p in glob.glob(pat, recursive=True):
        if '.test.' in p or 'inventory' in p:
            continue
        t = open(p, encoding='utf8').read()
        t = re.sub(r'/\*.*?\*/', '', t, flags=re.S)
        t = re.sub(r'(?m)(^|\s)//.*$', '', t)
        chars |= {c for c in t if '가' <= c <= '힣'}
chars |= set(EXTRA) | {chr(c) for c in range(0x20, 0x7F)} | set('·…–—₩▾▴▸→←↩−×※')

opt = subset.Options()
opt.layout_features = ['kern', 'tnum', 'calt', 'ccmp', 'liga', 'mark', 'mkmk', 'locl']
opt.flavor = 'woff2'
font = TTFont(SRC)
s = subset.Subsetter(opt)
s.populate(text=''.join(chars))
s.subset(font)
for rec in font['name'].names:
    if rec.nameID in (1, 3, 4, 6, 16, 25):
        rec.string = 'ChoiChoiCore'
font.flavor = 'woff2'
font.save(OUT)

print(len(font.getBestCmap()), '글자 →', OUT)
