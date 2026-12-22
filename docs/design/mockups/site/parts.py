"""The frame and the small pieces every site page is built from."""
import data
from ui import b, icon, t, write_page

NAV = [('work', 'My work', 'مهامي', '#'), ('report', 'Daily reports', 'التقارير اليومية', 'reports.html'),
       ('inspect', 'Inspections', 'طلبات الفحص', 'inspections.html'), ('ncr', 'NCRs', 'تقارير عدم المطابقة', 'ncrs.html'),
       ('drawings', 'Drawings', 'المخططات', '../document-control/register.html')]

def page(file, title, current, body, after='', styles=()):
    write_page(file, title, NAV, current, body, styles=('site.css', *styles), cls='site', after=after, menu=True)

def act(en, ar, icon_name, attrs=''):
    """A text button: the accent colour and an icon say that it does something."""
    return f'<button type="button" class="act" {attrs}>{icon(icon_name)}{t(en, ar)}</button>'

def badge(en, ar, tone='', state=''):
    attrs = f'class="badge {tone}"' + (f' data-state="{state}"' if state else '')
    return t(en, ar, 'span', attrs)

def card(en, ar, body, aside='', attrs=''):
    return f'<section class="panel card" {attrs}><header>{t(en, ar, "h2")}{aside}</header>{body}</section>'

def head(en, ar, ref, chips):
    return f'<div class="head">{t(en, ar, "h1")}<span class="badge">{b(ref)}</span>{chips}</div>'

def facts(rows):
    return '<dl class="facts">' + ''.join(f'{t(e, a, "dt")}<dd>{v}</dd>' for e, a, v in rows) + '</dl>'

def steps(items):
    """(css class, title en, ar, detail en, ar). `current` marks where the record is now."""
    out = ''
    for cls, en, ar, den, dar in items:
        current = ' aria-current="step"' if cls == 'current' else ''
        out += f'<li class="{cls}"{current}>{t(en, ar, "strong")}{t(den, dar, "small")}</li>'
    return f'<ol class="steps">{out}</ol>'

def bar(*children):
    """The one decision of the screen: fixed at the bottom on a phone, in the side column otherwise."""
    return '<div class="panel actionbar">' + ''.join(children) + '</div>'

def company_name(key):
    return t(*data.COMPANIES[key])

def choices(name, legend_en, legend_ar, options, chosen):
    """One decision among a few, none preselected. `options` are (choice, english, arabic)."""
    radios = ''.join(f'<label><input type="radio" name="{name}" data-choice="{key}" {"checked" if key == chosen else ""}>{t(e, a)}</label>' for key, e, a in options)
    return f'<fieldset class="choices">{t(legend_en, legend_ar, "legend")}{radios}</fieldset>'

def reason(css, en, ar, value_en='', value_ar=''):
    return f'<label class="field {css}">{t(en, ar)}<textarea rows="3" required data-ar="{value_ar}">{value_en}</textarea></label>'
