/** What the company routes of form templates ask for; only a company role carries them. */
export const TEMPLATE_PERMISSIONS = {
  create: 'form_template:create',
  edit: 'form_template:edit',
  publish: 'form_template:publish',
  retire: 'form_template:retire',
} as const;
