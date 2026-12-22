"""Page helpers shared by the mock-up generators. English and Arabic strings stay side by side."""
import pathlib
import re

MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']

def fmt(day):
    """8 Dec 2026: the app's en-AE medium style."""
    return f'{day.day} {MONTHS_EN[day.month-1]} {day.year}'

def fmt_ar(day):
    return f'{day.day} {MONTHS_AR[day.month-1]} {day.year}'

def isolate(ar):
    """Codes, dates and numbers keep their own direction inside an Arabic line (LRI ... PDI)."""
    return re.sub(r'[A-Za-z0-9](?:[A-Za-z0-9./:\-]*[A-Za-z0-9])?%?', lambda m: f'&#x2066;{m[0]}&#x2069;', ar)

def t(en, ar, tag='span', attrs=''):
    return f'<{tag} {attrs} data-ar="{isolate(ar)}">{en}</{tag}>'

def when(day):
    """A date as the design's rule shows it: day, month name, year, in both languages."""
    return t(fmt(day), fmt_ar(day), 'span', 'class="date"')

def label(en, ar):
    return f'aria-label="{en}" data-ar-label="{ar}"'

def b(s):
    return f'<bdi>{s}</bdi>'

ICONS = {
    'work': 'M4 5l1.5 1.5L8 4M11 5h6M4 10l1.5 1.5L8 9M11 10h6M4 15l1.5 1.5L8 14M11 15h6',
    'drawings': 'M3 4h14v12H3zM3 13h14M12 13v3', 'submittals': 'M5 3h7l3 3v11H5zM7.500 11l2 2 3.500-4',
    'rfi': 'M10 2.500a7.500 7.500 0 1 0 .01 0M8 8a2 2 0 1 1 2.500 2v1.500M10.500 14.500v.01', 'send': 'M3 10l14-6-5 13-2.500-5z',
    'select': 'M5 3l10 8-5 .5-2.500 4.500z', 'cloud': 'M6 15a3 3 0 0 1-.5-6 4.500 4.500 0 0 1 8.800-1A3.500 3.500 0 0 1 14 15z',
    'arrow': 'M5 15L15 5M8 5h7v7', 'text': 'M5 5V4h10v1M10 4v12M8 16h4', 'pen': 'M4 16l1-4 8-8 3 3-8 8zM11.500 5.500l3 3',
    'compare': 'M3 4h6v12H3zM11 4h6v12h-6z', 'minus': 'M5 10h10', 'plus': 'M5 10h10M10 5v10', 'fit': 'M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4',
    'prev': 'M12 5l-5 5 5 5', 'next': 'M8 5l5 5-5 5',
    'copy': 'M7 7h10v10H7zM13 7V3H3v10h4', 'check': 'M4 10l4 4 8-8', 'remove': 'M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11',
    'close': 'M5 5l10 10M15 5L5 15', 'menu': 'M3 5h14M3 10h14M3 15h14', 'comment': 'M3 4h14v10H9l-4 3v-3H3z',
    'info': 'M10 3a7 7 0 1 0 .01 0M10 9v5M10 6.500v.01',
    'report': 'M5 3h10v14H5zM8 7h4M8 10h4M8 13h3', 'inspect': 'M9 3a6 6 0 1 0 .01 0M13.500 13.500L17 17M6.500 9l2 2 3.500-4',
    'ncr': 'M10 3l8 14H2zM10 8v4M10 14.500v.01',
    'people': 'M7 4a3 3 0 1 0 .01 0M2 17c0-3 2.500-5 5-5s5 2 5 5M13 5a2.500 2.500 0 1 1 0 5M14 12c2.500 0 4 2 4 5',
    'attendance': 'M5 3h10v14H5zM8 17v-3h4v3M8 7h.01M12 7h.01M8 10h.01M12 10h.01',
}

def icon(n):
    flip = ' style="transform:scaleX(var(--flip,1))"' if n in ('prev', 'next', 'send') else ''
    return f'<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"{flip}><path d="{ICONS[n]}"/></svg>'

def thead(headings):
    return '<thead><tr>' + ''.join(t(e, a, 'th', f'scope="col" class="{c}"') for e, a, c in headings) + '</tr></thead>'

def write_page(file, title, nav_items, current, body, *, rail=False, cls='', after='', styles=(), menu=False):
    """`nav_items` are (icon, english, arabic, href). `styles` are extra sheets after the shared one."""
    nav = ''.join(f'<a href="{href}" title="{en}" data-ar-label="{ar}" aria-label="{en}"{" aria-current=\"page\"" if key == current else ""}>{icon(key)}{t(en, ar)}</a>' for key, en, ar, href in nav_items)
    menu_button = f'<button type="button" class="menu" {label("Menu", "القائمة")}>{icon("menu")}</button>' if menu else ''
    links = ''.join(f'\n<link rel="stylesheet" href="{href}">' for href in ('../shared/mock.css', *styles))
    html = f'''<!doctype html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} mock-up</title>{links}
<style>[dir='rtl'] svg.icon {{ --flip: -1; }}</style>
</head>
<body class="{'rail ' if rail else ''}{cls}">
<header class="top">{menu_button}<strong>MubinFlow</strong>{t('Marina Tower (demo)', 'برج المارينا (تجريبي)', 'span', 'class="project muted"')}<button type="button" class="lang end"></button></header>
<div class="shell">
<nav class="nav" {label('Project', 'المشروع')}>{nav}</nav>
<main>
{body}
</main>
</div>
{after}
<script src="../shared/mock.js"></script>
</body>
</html>
'''
    pathlib.Path(file).write_text(html, encoding='utf-8')
