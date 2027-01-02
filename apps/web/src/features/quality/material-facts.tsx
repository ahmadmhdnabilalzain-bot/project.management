import type { InspectionMaterial } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useProjectId } from '../../shell/use-project-id';
import { Fact } from './fact';

/** What was delivered, as the request says it. */
export function MaterialFacts({ material }: { readonly material: InspectionMaterial }) {
  const { t, i18n } = useTranslation('quality');
  const projectId = useProjectId() ?? '';
  const quantity = new Intl.NumberFormat(i18n.resolvedLanguage, {
    maximumFractionDigits: 3,
    numberingSystem: 'latn',
  }).format(material.quantity);
  const words = [
    ['brand', material.brand],
    ['model', material.model],
    ['batchOrHeatNo', material.batchOrHeatNo],
    ['quantity', `${quantity} ${material.uom}`],
    ['poRef', material.poRef],
    ['deliveryRef', material.deliveryRef],
    ['noMasReason', material.noMasReason],
    ['damageNotes', material.damageNotes],
  ] as const;

  return (
    <>
      {material.materialSubmittalId !== null && (
        <Fact label={t('material.submittal')}>
          <Link
            to="/projects/$projectId/document-control/submittals/$submittalId"
            params={{ projectId, submittalId: material.materialSubmittalId }}
            className="inline-flex min-h-11 items-center font-medium text-accent-text underline"
          >
            {t('material.openSubmittal')}
          </Link>
        </Fact>
      )}
      {words.map(
        ([field, value]) =>
          value !== null && (
            <Fact key={field} label={t(`material.${field}`)}>
              <bdi>{value}</bdi>
            </Fact>
          ),
      )}
    </>
  );
}
