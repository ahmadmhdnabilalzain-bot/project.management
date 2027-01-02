import qrcode from 'qrcode-generator';

/** The white margin a scanner needs around a code, in modules. */
const QUIET = 4;

function darkModules(text: string): { readonly path: string; readonly side: number } {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const count = code.getModuleCount();
  let path = '';
  for (let row = 0; row < count; row += 1) {
    for (let column = 0; column < count; column += 1) {
      if (code.isDark(row, column))
        path += `M${String(column + QUIET)} ${String(row + QUIET)}h1v1h-1z`;
    }
  }
  return { path, side: count + 2 * QUIET };
}

/** A QR code of an address. Black on white in every theme: a scanner needs the contrast. */
export function AddressCode({
  address,
  label,
}: {
  readonly address: string;
  readonly label: string;
}) {
  const { path, side } = darkModules(address);
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${String(side)} ${String(side)}`}
      shapeRendering="crispEdges"
      className="size-56 max-w-full rounded-control"
    >
      <rect width={side} height={side} fill="white" />
      <path d={path} fill="black" />
    </svg>
  );
}
