import { expect, test } from '@playwright/test';

const signupAndSeed = async (page: import('@playwright/test').Page) => {
  const email = `orders-${Date.now()}@linkzip.test`;
  await page.goto('/signup');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel(/비밀번호/).fill('E2E-password-1234');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: '가입하기' }).click();
  await page.getByLabel('이메일 인증코드').fill('123456');
  await page.getByRole('button', { name: '인증하고 가입 완료' }).click();
  await page.evaluate(() => {
    const key = 'linkzip:e2e:account';
    const account = JSON.parse(localStorage.getItem(key) || '{}');
    const username = account.data.profile.username;
    account.data.salesOrders = [
      {
        id: 'physical-order', blockId: 'store-product', targetUsername: username, productId: 'keyring', productName: '테스트 키링',
        amount: 8000, quantity: 1, productAmount: 5000, shippingFee: 3000, salesType: 'product', buyerName: '구매자',
        buyerContact: '010-1234-5678', buyerEmail: 'buyer@example.com', shippingAddress: '서울시 테스트구 1', postalCode: '01234',
        orderRequest: '문 앞에 놓아주세요', orderNumber: 'LZ-20260818-AABBCCDDEE', buyerContactNormalized: '01012345678',
        status: 'paid', fulfillmentStatus: 'preparing', carrier: '', trackingNumber: '', paymentProvider: 'toss', paymentMethod: '카드',
        paidAt: new Date().toISOString(), createdAt: new Date().toISOString(), afterSalesStatus: 'none', statusHistory: [],
      },
      {
        id: 'digital-order', blockId: 'store-digital', targetUsername: username, productId: 'guide', productName: '테스트 PDF',
        amount: 1200, quantity: 1, productAmount: 1200, shippingFee: 0, salesType: 'digital_file', buyerName: '디지털 구매자',
        buyerContact: '010-9999-9999', buyerEmail: 'digital@example.com', shippingAddress: '', postalCode: '', orderNumber: 'LZ-20260818-1122334455',
        buyerContactNormalized: '01099999999', status: 'paid', fulfillmentStatus: 'delivered', carrier: '', trackingNumber: '',
        paymentProvider: 'toss', paymentMethod: '카드', paidAt: new Date().toISOString(), createdAt: new Date().toISOString(), afterSalesStatus: 'none', statusHistory: [],
      },
      {
        id: 'foreign-order', blockId: 'store-foreign', targetUsername: 'another-store', productId: 'foreign', productName: '다른 스토어 상품',
        amount: 2000, salesType: 'product', buyerName: '외부', buyerContact: '010-0000-0000', buyerEmail: '', shippingAddress: '', postalCode: '',
        orderNumber: 'LZ-20260818-FFEEDDCCBB', buyerContactNormalized: '01000000000', status: 'paid', fulfillmentStatus: 'preparing', carrier: '', trackingNumber: '', createdAt: new Date().toISOString(),
      },
    ];
    localStorage.setItem(key, JSON.stringify(account));
  });
  await page.reload();
};

test('seller manages physical and digital orders with guarded workflow and preserved errors', async ({ page }) => {
  await signupAndSeed(page);
  await page.goto('/admin/store/orders');
  await expect(page.getByRole('heading', { name: '주문·배송 관리' })).toBeVisible();
  await expect(page.getByText('테스트 키링')).toBeVisible();
  await expect(page.getByText('다른 스토어 상품')).toHaveCount(0);

  await page.getByText('테스트 키링').locator('xpath=ancestor::article').getByRole('button', { name: /주문 상세/ }).click();
  await expect(page).toHaveURL(/orders\/physical-order/);
  await page.getByLabel('택배사').fill('CJ대한통운');
  await page.getByLabel('운송장 번호').fill('1234567890');
  await page.getByRole('button', { name: '운송장 등록 및 발송' }).click();
  await expect(page.getByText('발송 처리와 구매자 이메일 안내가 완료됐어요.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('CJ대한통운 · 1234567890')).toBeVisible();
  await page.getByRole('button', { name: '배송 완료 처리' }).click();
  await expect(page.getByText('배송 완료 처리가 완료됐어요.')).toBeVisible();

  await page.getByLabel('요청 유형').selectOption('return');
  await page.getByLabel('요청 사유').fill('상품 파손');
  await page.getByRole('button', { name: '고객 요청 기록하기' }).click();
  await expect(page.getByRole('complementary').getByText('반품 요청', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '승인' }).click();
  await expect(page.getByRole('complementary').getByText('반품 처리 중', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '처리 완료' }).click();
  await expect(page.getByRole('complementary').getByText('반품 완료', { exact: true })).toBeVisible();

  await page.getByLabel('판매자 메모').fill('입력값 보존 테스트');
  await page.evaluate(() => sessionStorage.setItem('linkzip:e2e:order-error', '의도된 주문 저장 실패'));
  await page.getByRole('button', { name: '메모 저장' }).click();
  await expect(page.getByRole('alert')).toContainText('의도된 주문 저장 실패');
  await expect(page.getByLabel('판매자 메모')).toHaveValue('입력값 보존 테스트');
  await page.evaluate(() => sessionStorage.removeItem('linkzip:e2e:order-error'));

  await page.goto('/admin/store/orders/digital-order');
  await expect(page.getByText('파일 전달 완료')).toBeVisible();
  await expect(page.getByRole('heading', { name: '배송 정보' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '배송 처리' })).toHaveCount(0);

  await page.goto('/admin/store/orders/foreign-order');
  await expect(page.getByRole('heading', { name: '주문을 찾을 수 없어요' })).toBeVisible();
});

test('buyer requests a return from order lookup and the seller sees it', async ({ page }) => {
  await signupAndSeed(page);
  await page.goto('/admin/header');
  await page.getByRole('button', { name: /E2E 디지털 상품/ }).first().click();
  await page.getByRole('button', { name: '주문조회' }).click();
  await page.getByLabel('주문자 이메일 *').fill('buyer@example.com');
  await page.getByLabel('주문자 휴대폰 번호').fill('010-1234-5678');
  await page.getByRole('button', { name: '주문 조회' }).click();
  await expect(page.getByText('테스트 키링')).toBeVisible();
  await page.getByRole('button', { name: '교환·반품·환불 요청' }).click();
  await page.getByLabel('요청 유형').selectOption('return');
  await page.getByText('요청 사유 *').locator('input').fill('사이즈가 맞지 않아요');
  await page.getByRole('button', { name: '요청 접수' }).click();
  await expect(page.getByText('요청이 판매자에게 접수됐어요.')).toBeVisible();
  await expect(page.getByText('반품 요청 접수')).toBeVisible();

  await page.goto('/admin/store/orders/physical-order');
  await expect(page.getByRole('complementary').getByText('반품 요청', { exact: true })).toBeVisible();
  await expect(page.getByText('사이즈가 맞지 않아요')).toBeVisible();
});
