"""The synthetic shop drawing: toilet core, level 5. Sheet units are SVG user units (1200 x 848)."""
import data

INK, THIN, FAINT, MARK = '#1d232b', '#4a525c', '#aab1ba', '#1f5fa8'

def line(x1, y1, x2, y2, w=1, c=THIN, dash=''):
    d = f' stroke-dasharray="{dash}"' if dash else ''
    return f'<path d="M{x1} {y1}L{x2} {y2}" stroke="{c}" stroke-width="{w}"{d} fill="none"/>'

def text(x, y, s, size=11, anchor='middle', weight=400, c=INK, extra=''):
    return f'<text x="{x}" y="{y}" font-size="{size}" text-anchor="{anchor}" font-weight="{weight}" fill="{c}" {extra}>{s}</text>'

def wall(x, y, w, h):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="url(#hatch)" stroke="{INK}" stroke-width="1.6"/>'

def door(hx, hy, r, leaf, to, label, lx, ly):
    """Hinge point, radius, open leaf end and closed end of the swing."""
    sweep = 1 if (leaf[0]-hx)*(to[1]-hy) - (leaf[1]-hy)*(to[0]-hx) > 0 else 0
    return (line(hx, hy, *leaf, 2.2, INK) + f'<path d="M{leaf[0]} {leaf[1]}A{r} {r} 0 0 {sweep} {to[0]} {to[1]}" fill="none" stroke="{THIN}" stroke-width=".8"/>'
            + f'<rect x="{lx-15}" y="{ly-9}" width="30" height="14" fill="#fff" stroke="{THIN}" stroke-width=".6"/>' + text(lx, ly+1.5, label, 9))

def wc(x, y):  # back against the wall at the top
    return (f'<g fill="#fff" stroke="{THIN}" stroke-width="1"><rect x="{x-17}" y="{y}" width="34" height="14" rx="2"/>'
            f'<ellipse cx="{x}" cy="{y+34}" rx="14" ry="20"/><ellipse cx="{x}" cy="{y+36}" rx="9" ry="14"/></g>')

def basin(x, y):  # counter against the wall at the bottom
    return f'<g fill="#fff" stroke="{THIN}" stroke-width="1"><ellipse cx="{x}" cy="{y}" rx="17" ry="12"/><circle cx="{x}" cy="{y+1}" r="2.5"/><path d="M{x-5} {y+14}h10" /></g>'

def level(x, y, s):
    return f'<circle cx="{x}" cy="{y}" r="6" fill="none" stroke="{INK}"/>' + line(x-9, y, x+9, y, .8, INK) + line(x, y-9, x, y+9, .8, INK) + text(x+13, y+4, s, 10, 'start')

def tick(x, y):
    return line(x-4, y+4, x+4, y-4, 1.4, INK)

def chain(start, sizes, at, key, vertical=False):
    """A dimension chain drawn from millimetres; a narrow end segment carries its figure outside."""
    pos = [start]
    for mm in sizes:
        pos.append(pos[-1] + mm / data.MM_PER_UNIT)
    a, z = pos[0] - 8, pos[-1] + 8
    out = [line(at, a, at, z, .7) if vertical else line(a, at, z, at, .7)]
    for p in pos:
        out += [line(at-8, p, at+8, p, .6), tick(at, p)] if vertical else [line(p, at-8, p, at+8, .6), tick(p, at)]
    for i, (p, q, mm) in enumerate(zip(pos, pos[1:], sizes)):
        narrow = q - p < 30 and len(sizes) > 1
        c = (p + q) / 2 if not narrow else (p - 24 if i == 0 else q + 24)
        extra = f'data-dim="{key}"' + (f' transform="rotate(-90 {at-5} {c})"' if vertical else '')
        out.append(text(at-5, c, mm, 10, extra=extra) if vertical else text(c, at-5, mm, 10, extra=extra))
    return ''.join(out)

def bubble(cx, cy, s):
    return f'<circle cx="{cx}" cy="{cy}" r="14" fill="#fff" stroke="{INK}"/>' + text(cx, cy+4, s, 12, weight=500)

def cloud(x, y, w, h, r=13):
    pts, n, m = [], round(w/(2*r)), round(h/(2*r))
    d = f'M{x} {y}'
    for i in range(n): d += f'a{w/n/2} {r*.8} 0 0 1 {w/n} 0'
    for i in range(m): d += f'a{r*.8} {h/m/2} 0 0 1 0 {h/m}'
    for i in range(n): d += f'a{w/n/2} {r*.8} 0 0 1 {-w/n} 0'
    for i in range(m): d += f'a{r*.8} {h/m/2} 0 0 1 0 {-h/m}'
    return f'<path d="{d}z" fill="none" stroke="{MARK}" stroke-width="2.6"/>'

def pin(n, x, y, label):
    return (f'<g class="svgpin" data-pin="{n}" tabindex="0" role="button" aria-label="{label}"><circle cx="{x}" cy="{y}" r="15" fill="{MARK}" stroke="#fff" stroke-width="2.5"/>'
            + text(x, y+5, n, 14, weight=500, c='#fff') + '</g>')

def title_block(number, name, subtitle, revisions, status):
    x = 952
    out = [f'<rect x="{x}" y="24" width="224" height="800" fill="none" stroke="{INK}" stroke-width="1.6"/>']
    def row(y, k, v, size=13):
        out.extend([line(x, y, x+224, y, .8, INK), text(x+10, y+15, k, 8.5, 'start', c=THIN), text(x+10, y+34, v, size, 'start', 500)])
    out.append(text(x+10, 46, 'GENERAL NOTES', 10, 'start', 500))
    for i, s in enumerate(['1. All dimensions in mm. Do not scale.', '2. Levels in metres above site datum.', '3. Wet areas: fall 1:80 to floor drain.', '4. Verify riser openings with MEP.', '5. Door schedule: see SHD-AR-030.']):
        out.append(text(x+10, 68+i*16, s, 9.5, 'start'))
    out.append(line(x, 372, x+224, 372, .8, INK)); out.append(text(x+10, 388, 'REVISIONS', 9, 'start', 500))
    for i, (r, d, s) in enumerate(revisions):
        yy = 408+i*17; out.extend([text(x+10, yy, r, 9.5, 'start', 500), text(x+32, yy, d, 9, 'start'), text(x+98, yy, s, 9, 'start')])
    row(524, 'PROJECT', 'Marina Tower (demo)')
    row(566, 'CONTRACTOR', 'Al Noor Contracting (demo)', 11.5)
    row(608, 'CONSULTANT', 'Atlas Consultants (demo)', 11.5)
    out.extend([line(x, 650, x+224, 650, .8, INK), text(x+10, 665, 'DRAWING TITLE', 8.5, 'start', c=THIN), text(x+10, 685, name, 13, 'start', 500), text(x+10, 702, subtitle, 10.5, 'start')])
    row(712, 'DRAWING NUMBER', number, 20)
    out.extend([line(x, 754, x+224, 754, .8, INK), line(x+74, 754, x+74, 796, .8, INK), line(x+148, 754, x+148, 796, .8, INK)])
    for i, (k, v) in enumerate([('REVISION', revisions[0][0]), ('SCALE', '1:50'), ('DATE', revisions[0][1])]):
        out.extend([text(x+8+i*74, 769, k, 8.5, 'start', c=THIN), text(x+8+i*74, 788, v, 11 if k == 'DATE' else 13, 'start', 500)])
    out.extend([line(x, 796, x+224, 796, .8, INK), text(x+112, 814, status, 10.5, weight=500)])
    return ''.join(out)

def plan():
    o = [f'<rect x="24" y="24" width="1152" height="800" fill="none" stroke="{INK}" stroke-width="1.6"/>']
    # Outer faces 144..816 by 164..604: 8400 x 5500 mm. Grids run on wall centre lines.
    for gx, s in [(152, '3'), (488, '4'), (808, '5')]:
        o += [line(gx, 78, gx, 90, .6, FAINT), line(gx, 134, gx, 164, .6, FAINT), line(gx, 604, gx, 660, .6, FAINT), bubble(gx, 64, s)]
    for gy, s in [(172, 'C'), (596, 'B')]:
        o += [line(86, gy, 144, gy, .6, FAINT), line(816, gy, 924, gy, .6, FAINT), bubble(72, gy, s)]
    o += ['<rect x="160" y="180" width="492" height="208" fill="url(#tile)"/>', '<rect x="160" y="492" width="640" height="96" fill="url(#tile)"/>']
    o += [wall(144, 164, 672, 16), wall(144, 588, 672, 16), wall(144, 180, 16, 408), wall(800, 180, 16, 408)]
    o += [wall(316, 180, 8, 208), wall(484, 180, 8, 208), wall(652, 180, 8, 120), wall(652, 356, 8, 32)]
    for a, b in [(160, 262), (310, 430), (478, 500), (572, 800)]:
        o.append(wall(a, 388, b-a, 8))
    o += [wall(160, 484, 86, 8), wall(296, 484, 504, 8)]
    for px, r in [(692, 16), (732, 12), (768, 9)]:
        o.append(f'<circle cx="{px}" cy="214" r="{r}" fill="#fff" stroke="{THIN}"/>')
    o += [text(730, 270, 'SERVICES RISER', 11, weight=500), text(730, 285, 'R-02', 10)]
    for x in (199, 277, 364, 444): o.append(wc(x, 182))
    o += [line(238, 180, 238, 290, 2, INK), line(404, 180, 404, 290, 2, INK)]
    for a, b in [(160, 180), (218, 258), (296, 316), (324, 345), (383, 425), (463, 484)]:
        o.append(line(a, 290, b, 290, 2, INK))
    for hx, n in [(180, 'D11'), (258, 'D12'), (345, 'D13'), (425, 'D14')]:
        o.append(door(hx, 290, 38, (hx, 328), (hx+38, 290), n, hx+24, 306))
    for x in (188, 230, 352, 396): o.append(basin(x, 368))
    o += [line(170, 352, 254, 352, 1), line(334, 352, 418, 352, 1)]
    o += [wc(540, 182), f'<path d="M508 198v60M572 198v40h-8" stroke="{INK}" stroke-width="3" fill="none"/>', basin(624, 194),
          f'<circle cx="556" cy="326" r="60" fill="none" stroke="{THIN}" stroke-dasharray="4 4"/>', text(548, 320, '⌀1500', 10)]
    o += [door(262, 388, 48, (262, 340), (310, 388), 'D01', 286, 416), door(430, 388, 48, (430, 340), (478, 388), 'D02', 454, 416),
          door(572, 396, 72, (572, 468), (500, 396), 'D03', 478, 436), door(652, 300, 56, (596, 300), (652, 356), 'D05', 694, 334),
          door(246, 492, 50, (246, 542), (296, 492), 'D00', 320, 516)]
    for x, y, a, b in [(226, 328, 'MALE WC', '5.01'), (388, 328, 'FEMALE WC', '5.02'), (608, 250, 'ACCESSIBLE WC', '5.03'), (480, 532, 'LOBBY', '5.00')]:
        o += [text(x, y, a, 10.5, weight=500), text(x, y+13, b, 9.5)]
    o += [level(360, 562, 'FFL +18.000'), level(528, 344, '+17.985')]
    # Section mark A-A, outside the walls.
    for x, a, z in [(112, 126, 142), (840, 818, 826)]:
        o += [f'<circle cx="{x}" cy="540" r="14" fill="#fff" stroke="{INK}"/>', text(x, 544, 'A', 12, weight=500),
              f'<path d="M{x-10} 526L{x} 510L{x+10} 526z" fill="{INK}"/>', line(a, 540, z, 540, 1.6, INK)]
    # Dimension chains: wall to wall, grid to grid, overall.
    half = data.WALL / 2 / data.MM_PER_UNIT
    o.append(chain(144, data.CHAIN_X, 122, 'cx'))
    o.append(chain(144 + half, data.GRID_X, 640, 'gx'))
    o.append(chain(144, [data.OVERALL_X], 674, 'ox'))
    o.append(chain(164, data.CHAIN_Y, 874, 'cy', vertical=True))
    o.append(chain(164 + half, data.GRID_Y, 908, 'gy', vertical=True))
    o.append(chain(164, [data.OVERALL_Y], 942, 'oy', vertical=True))
    o += [text(150, 730, 'PLAN: LEVEL 5 TOILET CORE', 15, 'start', 500), text(150, 752, 'Scale 1:50 at A1', 10, 'start'), line(150, 737, 372, 737, 1.6, INK)]
    return ''.join(o)

DEFS = ('<defs><pattern id="hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="#e3e6ea"/><path d="M0 0v5" stroke="#6b737d" stroke-width="1"/></pattern>'
        '<pattern id="tile" width="30" height="30" patternUnits="userSpaceOnUse"><path d="M30 0H0V30" fill="none" stroke="#e1e4e8" stroke-width="1"/></pattern></defs>')

_count = 0

def stamp(x, y, w=250):
    """The review stamp as the rendition prints it: organisation, code, reviewer, date, reference."""
    c = '#1f7a3a'
    return (f'<g transform="translate({x} {y}) scale({w/250})"><rect width="250" height="112" rx="4" fill="#fff" stroke="{c}" stroke-width="3"/>'
            + text(12, 22, 'ATLAS CONSULTANTS (DEMO)', 11.5, 'start', 500, c) + line(0, 32, 250, 32, 1, c)
            + text(12, 66, 'B', 34, 'start', 500, c) + text(48, 52, 'APPROVED WITH', 13, 'start', 500, c) + text(48, 68, 'COMMENTS', 13, 'start', 500, c)
            + line(0, 78, 250, 78, 1, c) + text(12, 93, 'Demo Reviewer · 22 Dec 2026', 10.5, 'start', 400, c)
            + text(12, 106, 'SUB-MT-SHD-0014 · R1', 10.5, 'start', 400, c) + '</g>')

SHOP = ('SHD-AR-014', 'LEVEL 5 TOILET CORE', 'Shop drawing: plan and finishes',
        [('R1', '07 Dec 2026', 'Comments incorporated'), ('R0', '16 Nov 2026', 'First submission')])

def sheet(label, block=SHOP, markup=False, stamped=False, watermark=False, status='SUBMITTED FOR APPROVAL', pins=('', '')):
    o = [f'<svg class="drawing" viewBox="0 0 1200 848" role="{"img" if not markup else "group"}" aria-label="{label}" direction="ltr" font-family="IBM Plex Sans, sans-serif">', DEFS,
         '<rect width="1200" height="848" fill="#fff"/>', plan(), title_block(*block, status)]
    if markup:
        o += ['<g class="layer mine">', cloud(588, 290, 80, 80), pin('1', 680, 286, pins[0]), pin('2', 536, 392, pins[1]), '</g>']
    if stamped: o.append(stamp(690, 700))
    if watermark: o.append(text(470, 450, 'SUPERSEDED', 120, weight=500, c='#b42318', extra='opacity=".22" transform="rotate(-28 470 420)" letter-spacing="6"'))
    o.append('</svg>')
    global _count
    _count += 1
    svg = ''.join(o)
    for name in ('hatch', 'tile'):
        svg = svg.replace(f'id="{name}"', f'id="{name}{_count}"').replace(f'url(#{name})', f'url(#{name}{_count})')
    return svg
