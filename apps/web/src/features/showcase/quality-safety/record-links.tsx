/** The way from a record to its drawing and its submittal in the registers of document control. */
import { Link } from '@tanstack/react-router';
import { useProjectId } from '../../../shell/use-project-id';
import { useNames } from './data';

const linkClass = 'text-accent-text underline';

/** The registers are searched by what identifies the record there: a number, or a title. */
export function DrawingLink({ drawing }: { readonly drawing: string }) {
  const projectId = useProjectId() ?? '';
  const label = useNames().drawing(drawing);
  const [number = label] = label.split(' ');
  return (
    <Link
      to={`/projects/${encodeURIComponent(projectId)}/document-control`}
      search={() => ({ q: number })}
      className={linkClass}
    >
      <bdi>{label}</bdi>
    </Link>
  );
}

export function SubmittalLink({ submittal }: { readonly submittal: string }) {
  const projectId = useProjectId() ?? '';
  const label = useNames().submittal(submittal);
  return (
    <Link
      to={`/projects/${encodeURIComponent(projectId)}/document-control/submittals`}
      search={() => ({ view: 'all', q: label.slice(label.indexOf(' ') + 1) })}
      className={linkClass}
    >
      <bdi>{label}</bdi>
    </Link>
  );
}
