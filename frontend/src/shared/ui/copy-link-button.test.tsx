import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CopyLinkButton } from './copy-link-button';

it('при отказе браузера показывает ссылку для ручного копирования и позволяет повторить', async () => {
  const user = userEvent.setup();
  const url = 'https://example.org:8443/j/demoactive';
  const write = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
  try {
    render(<CopyLinkButton url={url} />);
    const button = screen.getByRole('button', { name: 'Копировать ссылку' });
    await user.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Ссылка-приглашение' });
    const field = within(dialog).getByRole('textbox', { name: 'Ссылка на встречу' });
    expect(field).toHaveValue(url);
    expect(field).toHaveAttribute('readonly');
    await user.click(within(dialog).getByRole('button', { name: 'Закрыть' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(button);
    expect(await screen.findByText('Ссылка скопирована')).toBeVisible();
    expect(write).toHaveBeenLastCalledWith(url);
  } finally {
    write.mockRestore();
  }
});
