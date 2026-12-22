import { Card } from '../../components/ui';

/** Why there is no sheet, in the sheet's place. Not an error: it is how the project works. */
export function Statement({ children }: { readonly children: string }) {
  return (
    <Card className="grid min-h-48 place-items-center text-center text-text-muted">{children}</Card>
  );
}
