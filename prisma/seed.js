const { PrismaClient } = require('@prisma/client');
const { randomBytes, scryptSync } = require('crypto');

const prisma = new PrismaClient();

function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

const products = [
  {
    name: 'StreamPlus Premium - 1 Month',
    price: 1800,
    desc: 'One-month premium streaming access with HD playback.',
    fullDesc: 'A one-month premium streaming subscription with HD playback and access to the full digital library.',
    category: 'Streaming',
    productType: 'subscription',
    platform: 'StreamPlus',
    subscriptionDuration: '1 Month',
    deliveryMethod: 'email',
    stock: 18,
  },
  {
    name: 'GameVault Online - 3 Months',
    price: 3200,
    desc: 'Three months of online multiplayer and member offers.',
    fullDesc: 'A three-month gaming membership for online multiplayer, member discounts, and a rotating game collection.',
    category: 'Gaming',
    productType: 'subscription',
    platform: 'GameVault',
    subscriptionDuration: '3 Months',
    deliveryMethod: 'email',
    stock: 12,
  },
  {
    name: 'Creative Suite License',
    price: 5400,
    desc: 'A one-month license for a complete creative software suite.',
    fullDesc: 'A one-month digital license for creative applications, cloud storage, and premium support.',
    category: 'Software',
    productType: 'license',
    platform: 'Creative Suite',
    subscriptionDuration: '1 Month',
    deliveryMethod: 'email',
    stock: 25,
  },
  {
    name: 'Cloud Office Family - 1 Year',
    price: 7600,
    desc: 'One-year office productivity subscription for a household.',
    fullDesc: 'A one-year household plan for office productivity tools and shared cloud storage.',
    category: 'Software',
    productType: 'subscription',
    platform: 'Cloud Office',
    subscriptionDuration: '1 Year',
    deliveryMethod: 'email',
    stock: 10,
  },
  {
    name: 'Digital Games Gift Card',
    price: 2500,
    desc: 'Digital gift card delivered by email.',
    fullDesc: 'A digital store gift card delivered by email for games and downloadable content.',
    category: 'Gaming',
    productType: 'gift-card',
    platform: 'GameVault Store',
    subscriptionDuration: 'N/A',
    deliveryMethod: 'email',
    stock: 21,
  },
];

async function main() {
  const adminEmail = 'test.customer@proxmox-shop.local';
  const adminPassword = 'dev-test-password';
  const admin = await prisma.customer.findFirst({
    where: { email: adminEmail },
    orderBy: { id: 'asc' },
  });

  const adminCustomer = admin || await prisma.customer.create({
    data: {
      name: 'Test Administrator',
      email: adminEmail,
      password: hashPassword(adminPassword),
      address: '12 Sample Street',
      city: 'Algiers',
      phone: '+213555000001',
    },
  });
  await prisma.customer.update({
    where: { id: adminCustomer.id },
    data: { name: 'Test Administrator', password: hashPassword(adminPassword) },
  });
  await prisma.account.upsert({
    where: { email: adminEmail },
    update: { password: hashPassword(adminPassword), role: 'admin', customerId: adminCustomer.id },
    create: {
      email: adminEmail,
      password: hashPassword(adminPassword),
      role: 'admin',
      customerId: adminCustomer.id,
    },
  });

  const clientEmail = 'test.client@velorian.local';
  const clientPassword = 'dev-client-password';
  const client = await prisma.customer.findFirst({ where: { email: clientEmail }, orderBy: { id: 'asc' } });
  const clientCustomer = client || await prisma.customer.create({
    data: {
      name: 'Test Client',
      email: clientEmail,
      password: hashPassword(clientPassword),
    },
  });
  await prisma.customer.update({
    where: { id: clientCustomer.id },
    data: { name: 'Test Client', password: hashPassword(clientPassword) },
  });
  await prisma.account.upsert({
    where: { email: clientEmail },
    update: { password: hashPassword(clientPassword), role: 'customer', customerId: clientCustomer.id },
    create: {
      email: clientEmail,
      password: hashPassword(clientPassword),
      role: 'customer',
      customerId: clientCustomer.id,
    },
  });

  for (const product of products) {
    const existing = await prisma.product.findFirst({
      where: { name: product.name },
    });
    const { stock, ...productData } = product;
    const data = {
      ...productData,
      stock,
      inStock: true,
      pictures: [],
    };

    if (existing) {
      await prisma.product.update({ where: { id: existing.id }, data });
    } else {
      await prisma.product.create({ data });
    }
  }
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error('Database seed failed:', error);
    await prisma.$disconnect();
    process.exitCode = 1;
  });
