import { expect } from '@playwright/test';
import { test, completeAuthentication } from './helpers';

const ORIGIN = 'http://127.0.0.1:4173';

test('storage cards fit long settings and service presets can be saved', async ({ page }, info) => {
  test.setTimeout(60_000);
  await page.goto('/login');
  await page.getByLabel('邮箱地址', { exact: true }).fill(`storage-admin-${info.project.name}@example.test`);
  await page.getByLabel('密码', { exact: true }).fill('browser-test-password-2026');
  await completeAuthentication(page, '登录我的空间');
  await page.getByRole('button', { name: '跳过引导', exact: true }).click();
  const records = [
    { name: 'R'.repeat(40), kind: 'r2', config: { endpoint: `https://${'a'.repeat(32)}.eu.r2.cloudflarestorage.com`, bucket: 'b'.repeat(63), accessKeyId: 'fixture-id', secretAccessKey: 'fixture-secret', publicBaseUrl: 'https://images.example.test/' + 'p'.repeat(500) } },
    { name: 'W'.repeat(40), kind: 'webdav', config: { endpoint: 'https://dav.example.test/' + 'e'.repeat(500), path: 'd'.repeat(500), username: 'fixture-user', password: 'fixture-password' } },
  ];
  const created: string[] = [];
  try {
    for (const record of records) {
      const response = await page.request.post('/api/admin/storage', { headers: { Origin: ORIGIN }, data: record });
      expect(response.status()).toBe(201);
      created.push((await response.json()).provider.id);
    }
    await page.goto('/admin/storage');
    const card = page.locator('.storage-card').filter({ hasText: records[0].name });
    await expect(card).toBeVisible();
    const error = 'EndpointUnavailable:' + 'x'.repeat(400);
    await page.route(`**/api/admin/storage/${created[0]}/test`, route => route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error }) }));
    await card.getByRole('button', { name: '测试连接', exact: true }).click();
    await expect(card.locator('.connection-result')).toContainText(error);
    const widths = info.project.name === 'mobile' ? [393, 320] : [1440, 1100, 900, 700];
    for (const width of widths) {
      await page.setViewportSize({ width, height: 960 });
      await expect.poll(() => page.evaluate(() => {
        const grid = document.querySelector('.storage-grid')!.getBoundingClientRect();
        return [...document.querySelectorAll<HTMLElement>('.storage-card')].every(element => {
          const rect = element.getBoundingClientRect();
          return rect.left >= grid.left - 1 && rect.right <= grid.right + 1 && element.scrollWidth <= element.clientWidth + 1;
        }) && document.documentElement.scrollWidth <= innerWidth + 1;
      }), { message: `storage cards overflow at ${width}px` }).toBe(true);
      await expect(card.getByRole('heading', { name: records[0].name })).toBeVisible();
      await expect(card.getByRole('button', { name: '设为默认', exact: true })).toBeVisible();
    }
    await card.getByRole('button', { name: '编辑存储 ' + records[0].name, exact: true }).click();
    await expect(page.getByLabel('服务端点', { exact: true })).toHaveValue(records[0].config.endpoint);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('button', { name: '添加存储', exact: true }).click();
    const type = page.getByRole('combobox', { name: '存储类型', exact: true });
    await type.selectOption('cos');
    await expect(page.getByLabel('存储名称', { exact: true })).toHaveValue('腾讯云 COS');
    await expect(page.getByRole('switch', { name: '使用路径式寻址' })).toHaveAttribute('aria-checked', 'false');
    await page.getByLabel('Region', { exact: true }).fill('ap-shanghai');
    const endpoint = page.getByLabel('服务端点', { exact: true });
    await expect(endpoint).toHaveValue('https://cos.ap-shanghai.myqcloud.com');
    await endpoint.fill('https://cos.example.test');
    await page.getByLabel('Region', { exact: true }).fill('ap-beijing');
    await expect(endpoint).toHaveValue('https://cos.example.test');
    await page.getByLabel('存储桶名称', { exact: true }).fill('images-1250000000');
    await page.getByLabel('Access Key ID', { exact: true }).fill('test-access');
    await page.getByLabel('Secret Access Key', { exact: true }).fill('test-secret');
    const save = page.waitForResponse(response => new URL(response.url()).pathname === '/api/admin/storage' && response.request().method() === 'POST');
    await page.getByRole('button', { name: '保存配置', exact: true }).click();
    const response = await save;
    expect(response.status()).toBe(201);
    const { provider } = await response.json();
    created.push(provider.id);
    expect(provider.kind).toBe('s3');
    expect(provider.config).toMatchObject({ preset: 'cos', endpoint: 'https://cos.example.test', region: 'ap-beijing', forcePathStyle: false });
  } finally {
    for (const id of created) expect((await page.request.delete('/api/admin/storage/' + id, { headers: { Origin: ORIGIN } })).status()).toBe(200);
  }
});

test('account settings keep endpoints visible and show a new S3 secret once', async ({ page }, info) => {
  await page.goto('/login');
  await page.getByLabel('邮箱地址', { exact: true }).fill(`storage-admin-${info.project.name}@example.test`);
  await page.getByLabel('密码', { exact: true }).fill('browser-test-password-2026');
  await completeAuthentication(page, '登录我的空间');
  await page.getByRole('button', { name: '跳过引导', exact: true }).click();
  await page.goto('/app/settings');
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 850 });
  const apiPanel = page.getByRole('region', { name: 'API 访问令牌', exact: true });
  const s3Panel = page.getByRole('region', { name: 'S3 上传凭据', exact: true });
  const s3Address = s3Panel.getByText(`${ORIGIN}/s3`, { exact: true });
  await expect(apiPanel.getByText(`${ORIGIN}/api/images`, { exact: true })).toBeVisible();
  await expect(s3Address).toBeVisible();
  await expect(s3Panel.getByText('Region us-east-1 · 路径式寻址开启', { exact: true })).toBeVisible();
  expect(await s3Panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await apiPanel.getByRole('button', { name: '复制端点', exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(`${ORIGIN}/api/images`);
  await s3Panel.getByRole('button', { name: '复制端点', exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(`${ORIGIN}/s3`);
  await page.getByLabel('S3 凭据名称', { exact: true }).fill('Twikoo 评论');
  await page.getByRole('button', { name: '创建 S3 凭据', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'S3 上传凭据已创建' });
  const configuration = dialog.getByLabel('S3 连接配置', { exact: true });
  await expect(configuration).toHaveValue(/S3_SECRET_ACCESS_KEY=[A-Za-z0-9_-]{40}/);
  const values = await configuration.inputValue();
  expect(values).toContain(`IMAGE_CDN=s3\nS3_ENDPOINT=${ORIGIN}/s3\nS3_BUCKET=yy-`);
  expect(values).toContain('S3_REGION=us-east-1');
  expect(values).toContain('S3_FORCE_PATH_STYLE=true');
  await dialog.getByRole('button', { name: '复制 S3 配置' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(values);
  await dialog.getByRole('button', { name: '已保存，关闭' }).click();
  await page.reload();
  await expect(dialog).toBeHidden();
  await expect(s3Address).toBeVisible();
  await page.getByRole('button', { name: '撤销 S3 凭据 Twikoo 评论' }).click();
  await page.getByRole('button', { name: '确认撤销', exact: true }).click();
  await expect(page.getByText('还没有 S3 上传凭据。')).toBeVisible();
});
