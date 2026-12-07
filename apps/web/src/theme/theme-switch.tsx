import { useTranslation } from 'react-i18next';
import { THEME_PREFERENCES, type ThemePreference } from './theme-preference';
import { useTheme } from './theme-provider';

/**
 * The theme control: System, Light, Dark as one segmented group. Picking one is remembered per
 * browser; until then the system decides. The selected segment is the accent tint with accent
 * words (a selected state), never a filled accent button.
 */
export function ThemeSwitch() {
  const { t } = useTranslation('shell');
  const { preference, setPreference } = useTheme();

  return (
    <div
      role="group"
      aria-label={t('theme.label')}
      className="inline-flex items-stretch gap-0.5 rounded-control border border-border bg-surface p-0.5"
    >
      {THEME_PREFERENCES.map((option: ThemePreference) => (
        <button
          key={option}
          type="button"
          aria-pressed={preference === option}
          className="inline-flex min-h-8 items-center rounded-[calc(var(--radius-control)-2px)] px-3 text-sm font-medium text-text-muted transition-colors duration-(--dur-fast) ease-out not-aria-pressed:hover:bg-surface-2 not-aria-pressed:hover:text-text aria-pressed:bg-accent-soft aria-pressed:text-accent-text max-md:min-h-11"
          onClick={() => {
            setPreference(option);
          }}
        >
          {t(`theme.${option}`)}
        </button>
      ))}
    </div>
  );
}
