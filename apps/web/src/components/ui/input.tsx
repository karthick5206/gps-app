import { EyeIcon, EyeOffIcon } from 'lucide-react';
import { useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

export const inputClass =
  'flex h-9 w-full min-w-0 rounded-lg border border-input bg-card px-3 py-1 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 file:border-0 file:bg-transparent file:text-sm file:font-medium';

export function Input({ className, type = 'text', ...props }: ComponentProps<'input'>) {
  if (type === 'password') return <PasswordInput className={className} {...props} />;
  return <input type={type} data-slot="input" className={cn(inputClass, className)} {...props} />;
}

/** Every password box gets an eye button: show what was typed (while typing too), tap again to hide. */
function PasswordInput({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  return (
    <div className="relative w-full min-w-0">
      <input type={show ? 'text' : 'password'} data-slot="input" className={cn(inputClass, 'pr-10', className)} {...props} />
      <button
        type="button"
        tabIndex={-1}
        aria-label={show ? t('Hide password') : t('Show password')}
        aria-pressed={show}
        onClick={() => setShow((s) => !s)}
        disabled={props.disabled}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-50"
      >
        {show ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
      </button>
    </div>
  );
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea data-slot="textarea" className={cn(inputClass, 'h-auto min-h-20 py-2', className)} {...props} />;
}
