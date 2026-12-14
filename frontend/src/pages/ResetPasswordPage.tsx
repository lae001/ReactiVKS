import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';

import { confirmPasswordReset, requestPasswordReset } from '@/features/auth/api';
import { genericErrorMessage } from '@/features/auth/errors';
import { setLoginNotice } from '@/features/auth/notices';
import { emailSchema, passwordSchema } from '@/features/auth/schemas';
import { useAuthConfig } from '@/features/auth/use-auth-config';
import { ApiError } from '@/shared/api/problem';
import { clearSession } from '@/shared/api/session';
import { paths } from '@/shared/config/routes';
import { Button } from '@/shared/ui/button';
import { Field, FormError } from '@/shared/ui/field';

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const { passwordResetEnabled, configPending, configUnavailable, retryConfig } = useAuthConfig();
  let content;
  if (configPending) {
    content = <p role="status">Проверяем доступность восстановления…</p>;
  } else if (configUnavailable) {
    content = (
      <>
        <FormError>Не удалось проверить доступность восстановления пароля.</FormError>
        <Button className="self-start" variant="outline" onClick={() => void retryConfig()}>
          Повторить
        </Button>
      </>
    );
  } else if (!passwordResetEnabled) {
    content = <FormError>Восстановление пароля сейчас недоступно.</FormError>;
  } else {
    content = <ResetPasswordForm key={token ?? ''} token={token} />;
  }
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">
        {token !== null ? 'Новый пароль' : 'Восстановление пароля'}
      </h1>
      {content}
      <Link
        to={paths.login}
        replace
        className="self-start text-sm font-medium text-primary hover:underline"
      >
        Вернуться ко входу
      </Link>
    </div>
  );
}

function ResetPasswordForm({ token }: { token: string | null }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [fieldError, setFieldError] = useState<string>();
  const [error, setError] = useState<string>();
  const [invalidLink, setInvalidLink] = useState(false);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const confirming = token !== null;
  const badLink = invalidLink || (confirming && (!token || token.length > 128));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(undefined);
    const value = new FormData(event.currentTarget).get('reset-value');
    const result = (confirming ? passwordSchema : emailSchema).safeParse(value);
    setFieldError(result.error?.issues[0]?.message);
    if (!result.success) return;

    setPending(true);
    try {
      if (token) {
        await confirmPasswordReset(token, result.data);
        setLoginNotice('password_changed');
        clearSession();
        queryClient.clear();
        void navigate(paths.login, { replace: true });
      } else {
        await requestPasswordReset(result.data);
        setSent(true);
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'invalid_reset_token') {
        setInvalidLink(true);
      } else {
        setError(genericErrorMessage(cause, confirming ? 'сменить пароль' : 'отправить письмо'));
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      {badLink && (
        <div className="flex flex-col gap-3">
          <FormError>Ссылка недействительна или её срок истёк.</FormError>
          <Button asChild variant="outline" className="self-start">
            <Link to={paths.resetPassword} replace>
              Запросить новую ссылку
            </Link>
          </Button>
        </div>
      )}
      {sent && (
        <p role="status" className="text-sm text-muted-foreground">
          Если аккаунт с таким адресом существует, мы отправили письмо. Ссылка действует 30 минут.
        </p>
      )}
      {!badLink && !sent && (
        <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} noValidate>
          <Field
            id="reset-value"
            name="reset-value"
            label={confirming ? 'Новый пароль' : 'Электронная почта'}
            type={confirming ? 'password' : 'email'}
            autoComplete={confirming ? 'new-password' : 'email'}
            hint={confirming ? 'От 8 символов, с буквой и цифрой' : undefined}
            error={fieldError}
            readOnly={pending}
          />
          {error && <FormError>{error}</FormError>}
          <Button type="submit" disabled={pending}>
            {pending ? 'Подождите…' : confirming ? 'Сохранить пароль' : 'Отправить ссылку'}
          </Button>
        </form>
      )}
    </>
  );
}
