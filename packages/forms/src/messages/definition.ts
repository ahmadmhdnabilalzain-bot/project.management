import type { BilingualText } from '../dsl/text.js';
import type { ExprErrorCode } from '../expr/index.js';
import type { FORM_DEFINITION_INVALID, LintCode } from '../lint/codes.js';

/** Text for the author of a definition. `{name}` is filled from the issue's `params`. */
export const DEFINITION_MESSAGES: Readonly<
  Record<LintCode | typeof FORM_DEFINITION_INVALID, BilingualText>
> = {
  FORM_DEFINITION_INVALID: {
    en: 'The form definition is not valid.',
    ar: 'تعريف النموذج غير صالح.',
  },
  FORM_SCHEMA_INVALID: {
    en: 'This part of the form is missing or has the wrong form.',
    ar: 'هذا الجزء من النموذج مفقود أو بصيغة خاطئة.',
  },
  FORM_SCHEMA_VERSION_UNSUPPORTED: {
    en: 'This form format version is not supported.',
    ar: 'إصدار صيغة النموذج هذا غير مدعوم.',
  },
  FORM_LIMIT_EXCEEDED: { en: 'A size limit is exceeded.', ar: 'تم تجاوز أحد حدود الحجم.' },
  FORM_UNKNOWN_PROPERTY: { en: 'Unknown setting.', ar: 'إعداد غير معروف.' },
  FORM_KEY_DUPLICATE: { en: 'This key is used twice.', ar: 'هذا المفتاح مستخدم مرتين.' },
  FORM_KEY_RESERVED: { en: 'This key is a reserved word.', ar: 'هذا المفتاح كلمة محجوزة.' },
  FORM_OPTION_KEY_DUPLICATE: {
    en: 'This option key is used twice.',
    ar: 'مفتاح الخيار هذا مستخدم مرتين.',
  },
  FORM_LINEAGE_TYPE_CHANGED: {
    en: 'A field may not change its type between versions. Use a new key.',
    ar: 'لا يجوز تغيير نوع الحقل بين الإصدارات. استخدم مفتاحًا جديدًا.',
  },
  FORM_LINEAGE_OPTION_REMOVED: {
    en: 'An earlier option was removed. Mark it retired instead.',
    ar: 'أُزيل خيار سابق. علّمه كخيار متوقف بدلًا من ذلك.',
  },
  FORM_LINEAGE_KEY_MISMATCH: {
    en: 'This version belongs to another form.',
    ar: 'هذا الإصدار يخص نموذجًا آخر.',
  },
  FORM_TEXT_BLANK: { en: 'Text is required.', ar: 'النص مطلوب.' },
  FORM_BIDI_CONTROL: {
    en: 'Text contains a hidden direction control character.',
    ar: 'يحتوي النص على رمز خفي للتحكم في الاتجاه.',
  },
  FORM_TEXT_NOT_NFC: {
    en: 'Text is not in its standard character form.',
    ar: 'النص ليس بصيغة المحارف القياسية.',
  },
  FORM_TEXT_CONTROL_CHARACTER: {
    en: 'Text contains a control character.',
    ar: 'يحتوي النص على رمز تحكم.',
  },
  FORM_TEXT_MALFORMED: { en: 'Text is damaged.', ar: 'النص تالف.' },
  FORM_EXPRESSION_INVALID: {
    en: 'The condition or formula is not valid.',
    ar: 'الشرط أو المعادلة غير صالحة.',
  },
  FORM_EXPRESSION_NOT_BOOLEAN: {
    en: 'A condition must be true or false.',
    ar: 'يجب أن تكون نتيجة الشرط صواب أو خطأ.',
  },
  FORM_COMPUTED_TYPE_MISMATCH: {
    en: 'The formula gives another type than the field declares.',
    ar: 'نوع ناتج المعادلة يختلف عن نوع الحقل.',
  },
  FORM_COMPUTED_CYCLE: {
    en: 'Fields depend on each other: {cycle}.',
    ar: 'الحقول تعتمد على بعضها: {cycle}.',
  },
  FORM_EXPRESSION_READS_SIGNATURE: {
    en: 'A condition or formula may not read a signature field.',
    ar: 'لا يجوز أن يقرأ شرط أو معادلة حقل توقيع.',
  },
  FORM_HOST_FIELD_TYPE: {
    en: 'An inspection list holds check items only.',
    ar: 'لا تضم قائمة الفحص سوى بنود التحقق.',
  },
  FORM_HOST_CONDITION: {
    en: 'An inspection list always asks every item once. Remove the condition, rule or repeat.',
    ar: 'تطرح قائمة الفحص كل بند مرة واحدة دائمًا. أزل الشرط أو القاعدة أو التكرار.',
  },
  FORM_HOST_CHECK_SETTING: {
    en: 'In an inspection list “yes” passes and “not applicable” can always be chosen.',
    ar: 'في قائمة الفحص تعني «نعم» اجتياز البند، ويمكن دائمًا اختيار «لا ينطبق».',
  },
  FORM_HOST_KEY_UNBOUND: {
    en: 'This key is kept for inspection lists. Bind the form to inspections or change its key.',
    ar: 'هذا المفتاح مخصص لقوائم الفحص. اربط النموذج بالفحص أو غيّر مفتاحه.',
  },
  FORM_BIND_HOST_UNKNOWN: {
    en: 'Unknown record type to attach to.',
    ar: 'نوع سجل غير معروف للربط.',
  },
  FORM_AUDIENCE_PARTY_UNKNOWN: { en: 'Unknown party type.', ar: 'نوع طرف غير معروف.' },
  FORM_FACT_UNKNOWN: {
    en: 'A workflow value names no field.',
    ar: 'قيمة سير العمل لا تشير إلى أي حقل.',
  },
  FORM_FACT_TYPE: {
    en: 'This field type cannot be a workflow value.',
    ar: 'لا يمكن استخدام هذا النوع من الحقول كقيمة لسير العمل.',
  },
  FORM_FACT_MISMATCH: {
    en: 'The workflow value list and the field settings disagree.',
    ar: 'قائمة قيم سير العمل لا تتطابق مع إعدادات الحقل.',
  },
  FORM_FACT_DUPLICATE: { en: 'A workflow value is listed twice.', ar: 'قيمة سير عمل مكررة.' },
  FORM_SIGNER_PERMISSION_UNKNOWN: {
    en: 'Unknown signing permission.',
    ar: 'صلاحية توقيع غير معروفة.',
  },
  FORM_WORKFLOW_TEMPLATE_UNKNOWN: {
    en: 'Unknown workflow template.',
    ar: 'قالب سير عمل غير معروف.',
  },
  FORM_SIGNATURE_TYPED_REQUIRED: {
    en: 'A drawn signature must also allow typing.',
    ar: 'يجب أن يسمح التوقيع المرسوم بالتوقيع المكتوب أيضًا.',
  },
  FORM_SENSITIVITY_NOT_ALLOWED: {
    en: 'This information class is not allowed in forms.',
    ar: 'تصنيف المعلومات هذا غير مسموح في النماذج.',
  },
  FORM_COMPUTED_DISABLED: {
    en: 'Calculated fields are not enabled.',
    ar: 'الحقول المحسوبة غير مفعّلة.',
  },
  FORM_PRIMARY_LOCATION_MULTIPLE: {
    en: 'Only one field can be the main location.',
    ar: 'يمكن لحقل واحد فقط أن يكون الموقع الرئيسي.',
  },
  FORM_GEOTAG_REQUIRES_IMAGE: {
    en: 'A location stamp needs an image attachment.',
    ar: 'ختم الموقع الجغرافي يتطلب مرفقًا من نوع صورة.',
  },
  FORM_MONEY_UNIT: {
    en: 'This form carries no amounts, so money units are not allowed.',
    ar: 'هذا النموذج لا يحمل مبالغ، لذا لا يُسمح بوحدات العملة.',
  },
  FORM_CONTRACT_SCOPE_UNAVAILABLE: {
    en: 'Contract forms cannot be published yet',
    ar: 'لا يمكن نشر نماذج العقود بعد',
  },
  FORM_MONEY_NAMED_FIELD: {
    en: 'This field looks like money, and this form carries no amounts.',
    ar: 'يبدو أن هذا الحقل مالي، وهذا النموذج لا يحمل مبالغ.',
  },
  FORM_REQUIRED_CONFLICT: {
    en: 'A field is either always required or required by a condition, not both.',
    ar: 'الحقل إما إلزامي دائمًا أو إلزامي بشرط، وليس الاثنين.',
  },
  FORM_UNIT_UNKNOWN: { en: 'Unknown unit.', ar: 'وحدة غير معروفة.' },
  FORM_BOUNDS_INVALID: {
    en: 'The minimum and maximum do not make sense.',
    ar: 'الحد الأدنى والحد الأقصى غير منطقيين.',
  },
  FORM_REPEAT_ROW_LABEL_UNKNOWN: {
    en: 'The row title names no field of this section.',
    ar: 'عنوان الصف لا يشير إلى حقل في هذا القسم.',
  },
};

export const EXPRESSION_MESSAGES: Readonly<Record<ExprErrorCode, BilingualText>> = {
  EXPR_SYNTAX: { en: 'The formula cannot be read.', ar: 'تعذّرت قراءة المعادلة.' },
  EXPR_TOO_LONG: { en: 'The formula is too long.', ar: 'المعادلة طويلة جدًا.' },
  EXPR_TOO_COMPLEX: {
    en: 'The formula has too many parts.',
    ar: 'المعادلة تحتوي على أجزاء كثيرة جدًا.',
  },
  EXPR_TOO_DEEP: { en: 'The formula is nested too deeply.', ar: 'تداخل المعادلة عميق جدًا.' },
  EXPR_BUDGET: {
    en: 'The formula needs too much work.',
    ar: 'المعادلة تتطلب حسابات أكثر من المسموح.',
  },
  EXPR_UNKNOWN_REF: {
    en: 'The formula names an unknown field.',
    ar: 'تشير المعادلة إلى حقل غير معروف.',
  },
  EXPR_UNKNOWN_FN: {
    en: 'The formula uses an unknown function.',
    ar: 'تستخدم المعادلة دالة غير معروفة.',
  },
  EXPR_ARITY: { en: 'A function has the wrong number of values.', ar: 'عدد قيم الدالة غير صحيح.' },
  EXPR_TYPE: { en: 'The formula mixes value types.', ar: 'تخلط المعادلة بين أنواع القيم.' },
  EXPR_RANGE: { en: 'A value is outside the allowed range.', ar: 'قيمة خارج النطاق المسموح.' },
  EXPR_CYCLE: { en: 'A calculation depends on itself.', ar: 'الحساب يعتمد على نفسه.' },
};
