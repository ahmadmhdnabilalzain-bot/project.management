"""The synthetic shop drawing: toilet core, level 5. Sheet units are SVG user units (1200 x 848)."""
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

def dim(x1, x2, y, labels_at):
    out = [line(x1-8, y, x2+8, y, .7)]
    for x in labels_at[0]:
        out += [line(x, y-10, x, y+10, .6), line(x-4, y+4, x+4, y-4, 1.4, INK)]
    for a, b, s in zip(labels_at[0], labels_at[0][1:], labels_at[1]):
        out.append(text((a+b)/2, y-4, s, 10))
    return ''.join(out)

def vdim(x, ys, labels):
    out = [line(x, ys[0]-8, x, ys[-1]+8, .7)]
    for y in ys:
        out += [line(x-10, y, x+10, y, .6), line(x-4, y+4, x+4, y-4, 1.4, INK)]
    for a, b, s in zip(ys, ys[1:], labels):
        cy = (a+b)/2
        out.append(text(x-4, cy, s, 10, extra=f'transform="rotate(-90 {x-4} {cy})"'))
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
        yy = 408+i*17; out.extend([text(x+10, yy, r, 9.5, 'start', 500), text(x+38, yy, d, 9.5, 'start'), text(x+98, yy, s, 9.5, 'start')])
    row(524, 'PROJECT', 'Marina Tower (demo)')
    row(566, 'CONTRACTOR', 'Al Noor Contracting (demo)', 11.5)
    row(608, 'CONSULTANT', 'Atlas Consultants (demo)', 11.5)
    out.extend([line(x, 650, x+224, 650, .8, INK), text(x+10, 665, 'DRAWING TITLE', 8.5, 'start', c=THIN), text(x+10, 685, name, 13, 'start', 500), text(x+10, 702, subtitle, 10.5, 'start')])
    row(712, 'DRAWING NUMBER', number, 20)
    out.extend([line(x, 754, x+224, 754, .8, INK), line(x+74, 754, x+74, 796, .8, INK), line(x+148, 754, x+148, 796, .8, INK)])
    for i, (k, v) in enumerate([('REVISION', revisions[0][0]), ('SCALE', '1:50'), ('DATE', revisions[0][1])]):
        out.extend([text(x+8+i*74, 769, k, 8.5, 'start', c=THIN), text(x+8+i*74, 788, v, 13, 'start', 500)])
    out.extend([line(x, 796, x+224, 796, .8, INK), text(x+112, 814, status, 10.5, weight=500)])
    return ''.join(out)

def plan():
    o = [f'<rect x="24" y="24" width="1152" height="800" fill="none" stroke="{INK}" stroke-width="1.6"/>']
    for gx, s in [(150, '3'), (450, '4'), (810, '5')]:
        o += [line(gx, 78, gx, 690, .6, FAINT, '14 4 3 4'), bubble(gx, 64, s)]
    for gy, s in [(170, 'C'), (600, 'B')]:
        o += [line(86, gy, 900, gy, .6, FAINT, '14 4 3 4'), bubble(72, gy, s)]
    # Floor finish: 600 x 600 tiles in wet rooms.
    o += [f'<rect x="162" y="182" width="490" height="228" fill="url(#tile)"/>', f'<rect x="162" y="482" width="636" height="106" fill="url(#tile)"/>']
    # External and core walls, 200 thick.
    o += [wall(144, 164, 672, 18), wall(144, 588, 672, 18), wall(144, 182, 18, 406), wall(798, 182, 18, 406)]
    # Partitions, 100 thick, with door openings left in the corridor wall.
    o += [wall(321, 182, 10, 228), wall(490, 182, 10, 228), wall(652, 182, 10, 228)]
    for a, b in [(162, 266), (314, 436), (484, 542), (600, 798)]:
        o.append(wall(a, 410, b-a, 10))
    o += [wall(162, 472, 84, 10), wall(296, 472, 502, 10)]
    # Services riser with access door D05, which swings into the accessible WC door zone.
    o += [wall(662, 300, 136, 10), f'<path d="M668 188L792 294M792 188L668 294" stroke="{FAINT}"/>']
    for px, r in [(694, 16), (734, 12), (768, 9)]:
        o.append(f'<circle cx="{px}" cy="212" r="{r}" fill="#fff" stroke="{THIN}"/>')
    o += [text(730, 270, 'SERVICES RISER', 11, weight=500), text(730, 286, 'R-02', 10)]
    # Cubicles and fixtures.
    for x in (202, 281): o += [wc(x, 184)]
    for x in (371, 450): o += [wc(x, 184)]
    o += [line(242, 182, 242, 290, 2, INK), line(410, 182, 410, 290, 2, INK)]
    for a, b in [(162, 182), (220, 262), (300, 321), (331, 350), (390, 430), (468, 490)]:
        o.append(line(a, 290, b, 290, 2, INK))
    for hx, n in [(182, 'D11'), (262, 'D12')]: o.append(door(hx, 290, 38, (hx, 328), (hx+38, 290), n, hx+24, 312))
    for hx, n in [(350, 'D13'), (430, 'D14')]: o.append(door(hx, 290, 38, (hx, 328), (hx+38, 290), n, hx+24, 312))
    for x in (188, 236, 356, 404): o.append(basin(x, 392))
    o += [line(170, 374, 276, 374, 1), line(340, 374, 450, 374, 1)]
    o += [wc(540, 184), f'<path d="M508 200v70M572 200v44h-8" stroke="{INK}" stroke-width="3" fill="none"/>', basin(624, 196),
          f'<circle cx="575" cy="340" r="52" fill="none" stroke="{THIN}" stroke-dasharray="4 4"/>', text(575, 344, '⌀1500', 10)]
    o += [door(266, 410, 48, (266, 362), (314, 410), 'D01', 290, 438), door(436, 410, 48, (436, 362), (484, 410), 'D02', 460, 438),
          door(542, 420, 58, (542, 478), (600, 420), 'D03', 516, 446)]
    o += [door(662, 312, 70, (592, 312), (662, 382), 'D05', 628, 350)]
    o += [door(246, 472, 50, (246, 522), (296, 472), 'D00', 320, 500)]
    for x, y, a, b in [(240, 356, 'MALE WC', '5.01'), (408, 356, 'FEMALE WC', '5.02'), (606, 252, 'ACCESSIBLE WC', '5.03'), (480, 530, 'LOBBY', '5.00')]:
        o += [text(x, y, a, 10.5, weight=500), text(x, y+13, b, 9.5)]
    o += [level(360, 562, 'FFL +18.000'), level(512, 282, 'FFL +17.985'), line(600, 420, 542, 420, 1, THIN, '3 3')]
    o.append(f'<path d="M180 345l24 24m0-10v10h-10" stroke="{THIN}" fill="none"/>' + text(186, 340, '1:80', 9))
    # Section mark A-A.
    for x, a in [(112, 'start'), (836, 'end')]:
        o += [f'<circle cx="{x}" cy="536" r="14" fill="#fff" stroke="{INK}"/>', text(x, 540, 'A', 12, weight=500), f'<path d="M{x-10} 522L{x} 506L{x+10} 522z" fill="{INK}"/>']
    o += [line(126, 536, 190, 536, 1.6, INK, '18 5 4 5'), line(760, 536, 832, 536, 1.6, INK, '18 5 4 5')]
    # Dimension chains.
    o.append(dim(144, 816, 122, ([144, 162, 321, 490, 652, 798, 816], ['200', '3100', '3300', '3200', '2850', '200'])))
    o.append(dim(150, 810, 640, ([150, 450, 810], ['5880', '7050'])))
    o.append(dim(144, 816, 672, ([144, 816], ['13150'])))
    o.append(vdim(880, [164, 300, 410, 472, 606], ['2650', '2150', '1200', '2620']))
    o += [text(150, 730, 'PLAN: LEVEL 5 TOILET CORE', 15, 'start', 500), text(150, 748, 'Scale 1:50 at A1', 10, 'start'), line(150, 736, 372, 736, 1.6, INK)]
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
            + line(0, 78, 250, 78, 1, c) + text(12, 93, 'Demo Reviewer · 22.12.2026', 10.5, 'start', 400, c)
            + text(12, 106, 'SUB-MT-SHD-0014 · R1', 10.5, 'start', 400, c) + '</g>')

SHOP = ('SHD-AR-014', 'LEVEL 5 TOILET CORE', 'Shop drawing: plan and finishes',
        [('R1', '18.12.26', 'Comments incorporated'), ('R0', '27.11.26', 'First submission')])

def sheet(label, block=SHOP, markup=False, stamped=False, watermark=False, status='SUBMITTED FOR APPROVAL', pins=('', '')):
    o = [f'<svg class="drawing" viewBox="0 0 1200 848" role="{"img" if not markup else "group"}" aria-label="{label}" direction="ltr" font-family="IBM Plex Sans, sans-serif">', DEFS,
         '<rect width="1200" height="848" fill="#fff"/>', plan(), title_block(*block, status)]
    if markup:
        o += ['<g class="layer mine">', cloud(580, 296, 104, 100), pin('1', 686, 296, pins[0]), pin('2', 534, 408, pins[1]), '</g>']
    if stamped: o.append(stamp(690, 700))
    if watermark: o.append(text(470, 450, 'SUPERSEDED', 120, weight=500, c='#b42318', extra='opacity=".22" transform="rotate(-28 470 420)" letter-spacing="6"'))
    o.append('</svg>')
    global _count
    _count += 1
    svg = ''.join(o)
    for name in ('hatch', 'tile'):
        svg = svg.replace(f'id="{name}"', f'id="{name}{_count}"').replace(f'url(#{name})', f'url(#{name}{_count})')
    return svg
