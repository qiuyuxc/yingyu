import { expect, type Page } from '@playwright/test';
import { completeAuthentication, test } from './helpers';

const headers = { Origin: 'http://127.0.0.1:4173' };

async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('邮箱地址', { exact: true }).fill(`support-admin-${test.info().project.name}@example.test`);
  await page.getByLabel('密码', { exact: true }).fill('browser-test-password-2026');
  await completeAuthentication(page, '登录我的空间');
  await page.getByRole('button', { name: '跳过引导' }).click();
}

test('a guest can retrieve a private reply after leaving the login page, and an admin can close the thread', async ({ page }, info) => {
  test.setTimeout(75000);
  const title = `未收到登录邮件 ${info.project.name}`;
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/login');
  await page.getByRole('link', { name: /提交反馈/ }).click();
  await page.getByLabel('问题标题').fill(title);
  await page.getByLabel('问题描述').fill('已等待十分钟，收件箱中没有邮件。');
  await page.getByRole('button', { name: '提交反馈' }).click();
  const code = await page.locator('.connection-endpoint-address').innerText();
  expect(code.length).toBe(43);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await signIn(page);
  await page.goto('/admin/feedback');
  await page.getByRole('button', { name: new RegExp(title) }).click();
  await page.getByLabel('回复用户').fill('请在垃圾邮件中查看。');
  await page.getByRole('button', { name: '发送回复' }).click();
  await expect(page.getByText('已回复', { exact: true })).toBeVisible();
  await page.goto('/feedback');
  await page.getByRole('button', { name: '查询反馈' }).click();
  await page.getByLabel('反馈查询码').fill(code);
  await page.getByRole('button', { name: '查看回复' }).click();
  await expect(page.getByText('请在垃圾邮件中查看。')).toBeVisible();
  await page.getByLabel('补充说明').fill('已找到，谢谢。');
  await page.getByRole('button', { name: '发送补充' }).click();
  await expect(page.getByText('待回复', { exact: true })).toBeVisible();
  await page.goto('/admin/feedback');
  await page.getByRole('button', { name: new RegExp(title) }).click();
  await page.getByRole('button', { name: '关闭反馈' }).click();
  await expect(page.getByRole('button', { name: '重新打开' })).toBeVisible();
  await expect(page.getByLabel('回复用户')).toHaveCount(0);
});

test('admins configure Telegram and save verification settings without exposing secrets or activating the widget', async ({ page }, info) => {
  test.setTimeout(60000);
  await signIn(page);
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 820 });
  const protection = '/api/admin/protection';
  const original = await (await page.request.get(protection)).json();
  let storageId = '';
  try {
    await page.goto('/admin/storage');
    await page.getByRole('button', { name: '添加存储' }).click();
    await page.getByLabel('存储类型').selectOption('telegram');
    await expect(page.getByLabel('服务端点')).toHaveCount(0);
    await page.getByLabel('Bot Token').fill('123456789:' + 'x'.repeat(35));
    await page.getByLabel('聊天 ID').fill('-10012345678');
    const save = page.waitForResponse(r => r.url().endsWith('/api/admin/storage') && r.request().method() === 'POST');
    await page.getByRole('button', { name: '保存配置' }).click();
    const { provider } = await (await save).json();
    storageId = provider.id;
    expect(provider.config).toEqual({ chatId: '-10012345678' });
    await page.getByRole('button', { name: '编辑存储 Telegram' }).click();
    await expect(page.getByLabel('Bot Token')).toHaveValue('');
    await page.getByRole('button', { name: '取消' }).click();

    await page.goto('/admin/protection');
    await page.getByLabel('验证服务').selectOption('geetest');
    await page.getByLabel(/验证 ID/).fill('fixture-site');
    await page.getByLabel(/验证私钥/).fill('fixture-key');
    await page.getByLabel('登录 · 每个 IP').fill('25');
    await page.getByRole('button', { name: '保存安全设置' }).click();
    await expect(page.getByRole('link', { name: '测试已保存的配置' })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel(/验证私钥/)).toHaveValue('');
    await expect(page.getByLabel('登录 · 每个 IP')).toHaveValue('25');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect((await (await page.request.get('/api/site')).json()).captcha).toBeUndefined();
  } finally {
    expect((await page.request.patch(protection, { data: original, headers })).ok()).toBe(true);
    if (storageId) expect((await page.request.delete('/api/admin/storage/' + storageId, { headers })).ok()).toBe(true);
  }
});
