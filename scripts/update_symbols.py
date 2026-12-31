"""Build a local code-to-name index from JPX's end-of-month listing."""
import datetime, io, json, re, sys
from pathlib import Path
from urllib.request import urlopen
from urllib.parse import urljoin
import openpyxl

source = 'https://www.jpx.co.jp/markets/statistics-equities/misc/01.html'
target = Path('data/symbols.json')

def get_book():
    from bs4 import BeautifulSoup
    page = BeautifulSoup(urlopen(source, timeout=20).read(), 'html.parser')
    link = page.select_one('a[href$="/data_j.xlsx"]')
    url = urljoin(source, link['href'])
    if not url.startswith('https://www.jpx.co.jp/markets/'):
        raise ValueError('Unexpected source')
    return io.BytesIO(urlopen(url, timeout=30).read())

def build(book):
    rows = iter(openpyxl.load_workbook(book, read_only=True, data_only=True).active.values)
    if next(rows)[:3] != ('日付','コード','銘柄名'):
        raise ValueError('JPX columns changed')
    names, dates = {}, set()
    for date, code, name, *_ in rows:
        if date is None and code is None and name is None:
            continue
        dates.add(datetime.datetime.strptime(str(date), '%Y%m%d').date().isoformat())
        code = str(code)
        if not re.fullmatch('[0-9][0-9A-Z][0-9][0-9A-Z][0-9]?',code) or code in names or not isinstance(name,str) or not 0 < len(name.strip()) <= 160:
            raise ValueError('Invalid symbol')
        names[code] = name.strip()
    if len(dates)!=1 or len(names)<3500 or '7203' not in names:
        raise ValueError('Incomplete list')
    return dict(source=source, asOf=dates.pop(), names=names)

if __name__=='__main__':
    data = build(sys.argv[1] if len(sys.argv)>1 else get_book())
    if target.exists() and json.loads(target.read_text())['asOf'] > data['asOf']:
        raise ValueError('Outdated list')
    temp = target.with_suffix('.tmp')
    temp.write_text(json.dumps(data,ensure_ascii=False,sort_keys=True,indent=1)+'\n')
    temp.replace(target)
    print(data['asOf'],len(data['names']))
