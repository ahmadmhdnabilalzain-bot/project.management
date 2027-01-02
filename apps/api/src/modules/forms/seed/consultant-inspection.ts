/**
 * A site inspection the consultant makes on its own, such as a weekly look at a slab (L-061,
 * design consultant-site-inspections). Nobody requests it and it approves nothing: it records what
 * was seen, with photos, and what has to be done about it.
 */
import { identifier, option, text, type Text } from './checklist-parts.js';

const choice = (key: string, label: Text, options: readonly ReturnType<typeof option>[]) => ({
  key,
  type: 'choice',
  label: text(label),
  required: true,
  reportable: true,
  options,
});

const paragraph = (key: string, label: Text) => ({
  key,
  type: 'text',
  label: text(label),
  multiline: true,
  maxLength: 1000,
});

/** The rows of a repeating section. Named, so that the scheduler guard does not read a job here. */
const ROWS = { min: 0, max: 50 };

const finding = {
  key: 'findings',
  title: text(['Findings', 'الملاحظات']),
  repeat: ROWS,
  fields: [
    { ...paragraph('finding', ['What was seen', 'ما تمت مشاهدته']), required: true },
    choice(
      'severity',
      ['Weight', 'الأهمية'],
      [
        option('observation', ['Observation', 'ملاحظة للعلم']),
        option('action_required', ['Action required', 'يتطلب إجراءً']),
      ],
    ),
    {
      ...paragraph('action_required', ['What has to be done', 'الإجراء المطلوب']),
      visibleWhen: "severity == 'action_required'",
      requiredWhen: "severity == 'action_required'",
    },
    {
      key: 'photos',
      type: 'attachment',
      label: text(['Photos', 'الصور']),
      accept: 'image',
      max: 10,
    },
  ],
};

export const consultantSiteInspection = {
  schema: 1,
  key: 'consultant.site_inspection',
  title: text(['Consultant site inspection', 'معاينة موقع من الاستشاري']),
  kind: 'inspection',
  bind: { mode: 'standalone' },
  audience: { parties: ['consultant'] },
  sections: [
    {
      key: 'details',
      title: text(['Details', 'التفاصيل']),
      fields: [
        {
          key: 'sent_to',
          type: 'info',
          label: text([
            'The client and the consultants read this once it is submitted, and so does the main contractor when the project has one. With several main contractors it is not sent to any of them.',
            'يطّلع العميل والاستشاريون على هذا التقرير بعد تقديمه، وكذلك المقاول الرئيسي إذا كان للمشروع مقاول رئيسي واحد. وعند وجود أكثر من مقاول رئيسي لا يُرسل إلى أي منهم.',
          ]),
        },
        {
          key: 'area',
          type: 'location',
          label: text(['Area inspected', 'المنطقة المفحوصة']),
          required: true,
          primaryLocation: true,
        },
        {
          key: 'inspected_on',
          type: 'date',
          label: text(['Date of inspection', 'تاريخ الفحص']),
          required: true,
          notFuture: true,
        },
        choice(
          'element',
          ['What was inspected', 'ما تمت معاينته'],
          [
            option('slab', ['Slab', 'بلاطة']),
            option('columns_walls', ['Columns and walls', 'أعمدة وجدران']),
            option('blockwork', ['Blockwork', 'أعمال الطابوق']),
            option('waterproofing', ['Waterproofing', 'العزل المائي']),
            option('finishes', ['Finishes', 'التشطيبات']),
            option('mep', ['MEP works', 'الأعمال الكهروميكانيكية']),
            option('facade', ['Façade', 'الواجهات']),
            option('other', ['Other', 'أخرى']),
          ],
        ),
        {
          ...identifier('element_other', ['Describe it', 'حدده']),
          format: 'plain',
          visibleWhen: "element == 'other'",
          requiredWhen: "element == 'other'",
          required: false,
        },
      ],
    },
    finding,
    {
      key: 'outcome',
      title: text(['Outcome', 'النتيجة']),
      fields: [
        choice(
          'result',
          ['Overall', 'التقييم العام'],
          [
            option('satisfactory', ['Satisfactory', 'مُرضٍ']),
            option('with_comments', ['Satisfactory with comments', 'مُرضٍ مع ملاحظات']),
            option('unsatisfactory', ['Unsatisfactory', 'غير مُرضٍ']),
          ],
        ),
        paragraph('remarks', ['Remarks', 'ملاحظات عامة']),
        {
          key: 'inspector_signature',
          type: 'signature',
          label: text(['Inspector', 'المفتش']),
          methods: ['drawn', 'typed'],
          signerPermission: 'form_submission:submit',
          required: true,
        },
      ],
    },
  ],
};
