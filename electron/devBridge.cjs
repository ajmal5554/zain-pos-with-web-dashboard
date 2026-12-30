const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const bcrypt = require('bcryptjs');
const { randomBytes } = require('node:crypto');
const { createRequire } = require('node:module');

let prismaClientInstance = null;
let stockServiceModule = null;
let catalogueServiceModule = null;
let stockDraftServiceModule = null;
const typescriptModules = new Map();

function loadTypeScriptModule(sourcePath) {
    if (typescriptModules.has(sourcePath)) return typescriptModules.get(sourcePath).exports;
    const source = fs.readFileSync(sourcePath, 'utf8');
    const compiled = ts.transpileModule(source, {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2020,
            esModuleInterop: true,
        },
    }).outputText;
    const mod = { exports: {} };
    typescriptModules.set(sourcePath, mod);
    const sourceRequire = createRequire(sourcePath);
    const localRequire = (name) => {
        if (name.startsWith('.')) {
            const absolute = path.resolve(path.dirname(sourcePath), name);
            const tsPath = absolute.endsWith('.ts') ? absolute : `${absolute}.ts`;
            if (fs.existsSync(tsPath)) return loadTypeScriptModule(tsPath);
        }
        return sourceRequire(name);
    };
    try {
        new Function('require', 'exports', 'module', compiled)(localRequire, mod.exports, mod);
        return mod.exports;
    } catch (error) {
        typescriptModules.delete(sourcePath);
        throw error;
    }
}

function getPrisma() {
    if (!prismaClientInstance) {
        const { PrismaClient } = require('../prisma/generated/client');
        const dbPath = path.resolve(__dirname, '../prisma', process.env.ZAIN_POS_DEMO_MODE === '1' ? 'pos-demo.db' : 'pos.db');
        prismaClientInstance = new PrismaClient({
            datasources: {
                db: {
                    url: `file:${dbPath}`,
                },
            },
        });
    }
    return prismaClientInstance;
}

function getStockService() {
    if (!stockServiceModule) {
        stockServiceModule = loadTypeScriptModule(path.resolve(__dirname, 'stock.service.ts'));
    }
    return stockServiceModule;
}

function getCatalogueService() {
    if (!catalogueServiceModule) {
        catalogueServiceModule = loadTypeScriptModule(path.resolve(__dirname, 'catalogue.service.ts'));
    }
    return catalogueServiceModule;
}

function getStockDraftService() {
    if (!stockDraftServiceModule) {
        stockDraftServiceModule = loadTypeScriptModule(path.resolve(__dirname, 'stock-draft.service.ts'));
    }
    return stockDraftServiceModule;
}

let creditNoteServiceModule = null;
function getCreditNoteService() {
    if (!creditNoteServiceModule) {
        creditNoteServiceModule = loadTypeScriptModule(path.resolve(__dirname, 'credit-note.service.ts'));
    }
    return creditNoteServiceModule;
}

let messagingServiceModule = null;
function getMessagingService() {
    if (!messagingServiceModule) {
        messagingServiceModule = loadTypeScriptModule(path.resolve(__dirname, 'messaging.service.ts'));
    }
    return messagingServiceModule;
}

function createDevBridgeHandler(options = {}) {
    const {
        SessionAuthStore, resolveAuthenticatedSessionUser, maskSessionResult, containsSensitiveQueryField,
    } = loadTypeScriptModule(path.resolve(__dirname, 'session-auth.service.ts'));
    const sessions = options.sessions || new SessionAuthStore();
    const fail = (message, statusCode) => Object.assign(new Error(message), { statusCode });
    return async function devBridgeHandler(req, res) {
        // Browser sessions are usable only from this preview's own origin.
        if (req.headers.origin) {
            let sameOrigin = false;
            try {
                const protocol = req.socket?.encrypted ? 'https:' : 'http:';
                sameOrigin = new URL(req.headers.origin).origin === `${protocol}//${req.headers.host}`;
            } catch {}
            if (!sameOrigin) {
                res.statusCode = 403;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ success: false, error: 'Cross-origin bridge access is not permitted' }));
                return;
            }
            res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
            res.setHeader('Vary', 'Origin');
        }
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

        if (req.method === 'OPTIONS') {
            res.statusCode = 204;
            res.end();
            return;
        }

        if (req.method !== 'POST') {
            res.statusCode = 405;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Method Not Allowed' }));
            return;
        }

        let bodyStr = '';
        req.on('data', (chunk) => {
            bodyStr += chunk;
        });

        req.on('end', async () => {
            res.setHeader('Content-Type', 'application/json');
            try {
                const { channel, args } = JSON.parse(bodyStr || '{}');
                const prisma = options.prisma || getPrisma();
                const authorization = String(req.headers.authorization || '');
                const sessionToken = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
                let user = null;
                let responseData = { success: false, error: 'Unknown IPC channel' };

                if (channel === 'auth:logout') {
                    if (sessionToken) {
                        const logoutUserId = typeof sessions.resolve === 'function'
                            ? sessions.resolve(sessionToken)
                            : sessions.get?.(sessionToken);
                        if (logoutUserId) {
                            try {
                                const ah = loadTypeScriptModule(path.resolve(__dirname, './audit.helper.ts'));
                                await ah.writeAuditLog(prisma, {
                                    action: 'USER_LOGOUT',
                                    category: 'auth',
                                    userId: logoutUserId,
                                    summary: 'User logged out (dev bridge)',
                                }).catch(() => {});
                            } catch {}
                        }
                        sessions.clear(sessionToken);
                    }
                    res.statusCode = 200;
                    res.end(JSON.stringify({ success: true }));
                    return;
                }
                if (channel === 'auth:login') {
                    if (sessionToken) sessions.clear(sessionToken);
                } else if (channel !== 'users:listForLogin') {
                    try { user = await resolveAuthenticatedSessionUser(prisma, sessions, sessionToken); }
                    catch (error) { throw fail(error.message, 401); }
                }
                if ((channel === 'catalogue:saveProduct' || channel === 'catalogue:generateBarcode') &&
                    user.role !== 'ADMIN' && !user.permManageProducts) {
                    throw fail('Permission Denied: You do not have permission to manage products.', 403);
                }
                if ((channel === 'print:label' || channel === 'print:testLabel' || channel === 'print:cancelLabelJobs') &&
                    user.role !== 'ADMIN' && !user.permPrintSticker) {
                    throw fail('Permission Denied: You do not have permission to print labels.', 403);
                }
                if (channel.startsWith('stockDraft:') &&
                    user.role !== 'ADMIN' && !user.permManageInventory) {
                    throw fail('Permission Denied: You do not have permission to manage inventory or stock drafts.', 403);
                }

                switch (channel) {
                    case 'users:listForLogin': {
                        const users = await prisma.user.findMany({
                            where: { isActive: true },
                            orderBy: { name: 'asc' },
                            select: {
                                id: true,
                                username: true,
                                name: true,
                                role: true,
                                isActive: true,
                            },
                        });
                        responseData = { success: true, data: users };
                        break;
                    }

                    case 'auth:login': {
                        const { username, password } = args || {};
                        if (typeof username !== 'string' || typeof password !== 'string') {
                            throw fail('Invalid username or password', 401);
                        }
                        const loginUser = await prisma.user.findUnique({
                            where: { username },
                            select: {
                                id: true,
                                username: true,
                                password: true,
                                name: true,
                                role: true,
                                isActive: true,
                                permPrintSticker: true,
                                permAddItem: true,
                                permDeleteProduct: true,
                                permVoidSale: true,
                                permViewReports: true,
                                permViewSales: true,
                                permViewGstReports: true,
                                permManageProducts: true,
                                permEditSettings: true,
                                permEditSales: true,
                                permManageInventory: true,
                                permManageUsers: true,
                                permViewCostPrice: true,
                                permChangePayment: true,
                                permDeleteAudit: true,
                                permBulkUpdate: true,
                                permBackDateSale: true,
                                permViewInsights: true,
                                permManageCashDrawer: true,
                                maxDiscount: true,
                            },
                        });

                        if (!loginUser) {
                            try {
                                const ah = loadTypeScriptModule(path.resolve(__dirname, './audit.helper.ts'));
                                await ah.writeAuditLog(prisma, {
                                    action: 'LOGIN_FAILED',
                                    category: 'auth',
                                    userId: null,
                                    summary: `Failed login attempt for unknown username "${String(username || '').slice(0, 80)}"`,
                                    metadata: { attemptedUsername: String(username || '').slice(0, 80), reason: 'Unknown username' },
                                }).catch(() => {});
                            } catch {}
                            responseData = { success: false, error: 'Invalid username or password' };
                            break;
                        }

                        if (!loginUser.isActive) {
                            try {
                                const ah = loadTypeScriptModule(path.resolve(__dirname, './audit.helper.ts'));
                                await ah.writeAuditLog(prisma, {
                                    action: 'LOGIN_FAILED',
                                    category: 'auth',
                                    userId: loginUser.id,
                                    summary: `Blocked login attempt for disabled user "${loginUser.username}"`,
                                    metadata: { attemptedUsername: loginUser.username, reason: 'Account disabled' },
                                }).catch(() => {});
                            } catch {}
                            responseData = { success: false, error: 'User account is disabled' };
                            break;
                        }

                        const storedPassword = String(loginUser.password || '');
                        let valid = false;
                        if (storedPassword.startsWith('$2a$') || storedPassword.startsWith('$2b$')) {
                            valid = await bcrypt.compare(password, storedPassword);
                        } else {
                            valid = password === storedPassword;
                        }

                        if (!valid) {
                            try {
                                const ah = loadTypeScriptModule(path.resolve(__dirname, './audit.helper.ts'));
                                await ah.writeAuditLog(prisma, {
                                    action: 'LOGIN_FAILED',
                                    category: 'auth',
                                    userId: loginUser.id,
                                    summary: `Failed login attempt (wrong password) for user "${loginUser.username}"`,
                                    metadata: { attemptedUsername: loginUser.username, reason: 'Invalid password' },
                                }).catch(() => {});
                            } catch {}
                            responseData = { success: false, error: 'Invalid username or password' };
                            break;
                        }

                        try {
                            const ah = loadTypeScriptModule(path.resolve(__dirname, './audit.helper.ts'));
                            await ah.writeAuditLog(prisma, {
                                action: 'USER_LOGIN',
                                category: 'auth',
                                userId: loginUser.id,
                                summary: `User "${loginUser.username}" logged in`,
                                metadata: { username: loginUser.username, role: loginUser.role },
                            }).catch(() => {});
                        } catch {}

                        const { password: _p, ...safeUser } = loginUser;
                        const token = randomBytes(32).toString('hex');
                        sessions.bind(token, loginUser.id);
                        responseData = { success: true, data: safeUser, sessionToken: token };
                        break;
                    }

                    case 'stock:getOverview': {
                        const stockService = getStockService();
                        responseData = await stockService.getStockOverview(prisma, { ...args, userId: user.id });
                        break;
                    }

                    case 'stock:getMovements': {
                        const stockService = getStockService();
                        responseData = await stockService.getStockMovements(prisma, { ...args, userId: user.id });
                        break;
                    }

                    case 'stockDraft:list': {
                        const stockDraftService = options.stockDraftService || getStockDraftService();
                        const result = await stockDraftService.listDrafts(prisma, args, user);
                        responseData = { success: true, data: result };
                        break;
                    }

                    case 'stockDraft:get': {
                        const stockDraftService = options.stockDraftService || getStockDraftService();
                        const result = await stockDraftService.getDraft(prisma, args, user);
                        responseData = { success: true, data: result };
                        break;
                    }

                    case 'stockDraft:searchVariants': {
                        const stockDraftService = options.stockDraftService || getStockDraftService();
                        const result = await stockDraftService.searchPreparedVariants(prisma, args, user);
                        responseData = { success: true, data: result };
                        break;
                    }

                    case 'stockDraft:create': {
                        const stockDraftService = options.stockDraftService || getStockDraftService();
                        const result = await stockDraftService.createDraft(prisma, args, user);
                        responseData = { success: true, data: result };
                        break;
                    }

                    case 'stockDraft:save': {
                        const stockDraftService = options.stockDraftService || getStockDraftService();
                        const result = await stockDraftService.saveDraft(prisma, args, user);
                        responseData = { success: true, data: result };
                        break;
                    }

                    case 'stockDraft:cancel': {
                        const stockDraftService = options.stockDraftService || getStockDraftService();
                        const result = await stockDraftService.cancelDraft(prisma, args, user);
                        responseData = { success: true, data: result };
                        break;
                    }

                    case 'catalogue:saveProduct': {
                        const catalogueService = options.catalogueService || getCatalogueService();
                        const saved = await catalogueService.saveProduct(prisma, args, user);
                        responseData = { success: true, data: saved };
                        break;
                    }

                    case 'catalogue:getProduct': {
                        const catalogueService = options.catalogueService || getCatalogueService();
                        const product = await catalogueService.getProduct(prisma, args?.id, user);
                        responseData = { success: true, data: product };
                        break;
                    }

                    case 'catalogue:listProducts': {
                        const catalogueService = options.catalogueService || getCatalogueService();
                        const products = await catalogueService.listProducts(prisma, args || {}, user);
                        responseData = { success: true, data: products };
                        break;
                    }

                    case 'catalogue:checkBarcode': {
                        const catalogueService = options.catalogueService || getCatalogueService();
                        const check = await catalogueService.checkBarcode(prisma, args?.barcode, args?.excludeVariantId);
                        responseData = { success: true, data: check };
                        break;
                    }

                    case 'catalogue:listVariants': {
                        const catalogueService = options.catalogueService || getCatalogueService();
                        responseData = { success: true, data: await catalogueService.listVariants(prisma, args || {}, user) };
                        break;
                    }

                    case 'catalogue:generateBarcode': {
                        const catalogueService = options.catalogueService || getCatalogueService();
                        responseData = { success: true, data: await catalogueService.reserveBarcode(prisma, args || {}, user) };
                        break;
                    }

                    case 'print:label':
                    case 'print:testLabel':
                    case 'print:cancelLabelJobs':
                        responseData = { success: false, error: 'Hardware printing not available in web browser' };
                        break;

                    case 'settings:get': {
                        const setting = await prisma.setting.findUnique({
                            where: { key: args?.key },
                        });
                        responseData = { success: true, data: setting?.value ?? null };
                        break;
                    }

                    case 'insights:get': {
                        responseData={success:true,data:await loadTypeScriptModule(path.resolve(__dirname,'insights.service.ts')).getBusinessInsights(prisma,user)};
                        break;
                    }

                    case 'manager:getReport': {
                        const managerSvc = loadTypeScriptModule(path.resolve(__dirname, 'manager.service.ts'));
                        responseData = { success: true, data: await managerSvc.getStoreManagerReport(prisma, user) };
                        break;
                    }

                    case 'manager:ask': {
                        const managerSvc = loadTypeScriptModule(path.resolve(__dirname, 'manager.service.ts'));
                        responseData = { success: true, data: await managerSvc.askDesktopStoreManager(prisma, args || {}, user) };
                        break;
                    }

                    case 'manager:refreshIdeas': {
                        const managerSvc = loadTypeScriptModule(path.resolve(__dirname, 'manager.service.ts'));
                        responseData = { success: true, data: await managerSvc.refreshDesktopProactiveIdeas(prisma, user) };
                        break;
                    }

                    case 'manager:applyAction': {
                        const managerSvc = loadTypeScriptModule(path.resolve(__dirname, 'manager.service.ts'));
                        responseData = await managerSvc.executeManagerAction(prisma, args, user);
                        break;
                    }

                    case 'manager:getConfig': {
                        const managerSvc = loadTypeScriptModule(path.resolve(__dirname, 'manager.service.ts'));
                        responseData = { success: true, data: await managerSvc.getManagerConfig(prisma, user) };
                        break;
                    }

                    case 'manager:saveConfig': {
                        if (user.role !== 'ADMIN' && !user.permEditSettings) {
                            throw fail('Permission Denied: You do not have permission to edit AI Manager settings.', 403);
                        }
                        const managerSvc = loadTypeScriptModule(path.resolve(__dirname, 'manager.service.ts'));
                        responseData = { success: true, data: await managerSvc.saveManagerConfig(prisma, args || {}, user) };
                        break;
                    }

                    case 'manager:getMcpInfo': {
                        const managerSvc = loadTypeScriptModule(path.resolve(__dirname, 'manager.service.ts'));
                        responseData = { success: true, data: await managerSvc.getMcpConnectionInfo(prisma, user) };
                        break;
                    }

                    case 'manager:syncMobileDirectives': {
                        responseData = { success: false, error: 'Mobile sync requires the desktop Electron app.' };
                        break;
                    }

                    case 'settings:set': {
                        if (user.role !== 'ADMIN' && !user.permEditSettings) {
                            throw fail('Permission Denied: You do not have permission to edit settings.', 403);
                        }
                        const { key, value } = args || {};
                        await prisma.setting.upsert({
                            where: { key },
                            update: { value },
                            create: { key, value },
                        });
                        try {
                            const ah = loadTypeScriptModule(path.resolve(__dirname, './audit.helper.ts'));
                            const sanitized = ah.sanitizeSettingValueForAudit(key, value);
                            await ah.writeAuditLog(prisma, {
                                action: 'SETTING_UPDATE',
                                category: 'system',
                                userId: user.id,
                                summary: `Setting "${key}" ${sanitized.summarySuffix}`,
                                entity: { kind: 'Setting', id: key, label: key },
                                metadata: { key, isSensitive: sanitized.isSensitive, ...(sanitized.preview ? { preview: sanitized.preview } : {}), detail: sanitized.summarySuffix },
                            }).catch(() => {});
                        } catch {}
                        responseData = { success: true };
                        break;
                    }

                    case 'db:secureQuery': {
                        const { model, method, args: queryArgs } = args || {};
                        const allowedModels = [
                            'user', 'product', 'productVariant', 'category', 'customer',
                            'sale', 'saleItem', 'auditLog', 'inventoryMovement', 'setting',
                        ];
                        const allowedReadMethods = [
                            'findUnique', 'findFirst', 'findMany', 'count', 'aggregate', 'groupBy',
                        ];
                        const allowedMutationMethods = ['create', 'update', 'updateMany', 'delete', 'upsert'];
                        if (!allowedModels.includes(model)) {
                            responseData = { success: false, error: `Model '${model}' not permitted` };
                            break;
                        }
                        const isMutation = allowedMutationMethods.includes(method);
                        if (!allowedReadMethods.includes(method) && !isMutation) {
                            responseData = { success: false, error: `Method '${method}' not permitted` };
                            break;
                        }
                        if (isMutation) {
                            const canMutateModel =
                                (model === 'customer') ||
                                (model === 'category' && (user.role === 'ADMIN' || user.permManageProducts)) ||
                                (['product', 'productVariant'].includes(model) && (user.role === 'ADMIN' || user.permDeleteProduct) &&
                                    ['update', 'updateMany'].includes(method) &&
                                    Object.keys(queryArgs?.data || {}).length === 1 && queryArgs?.data?.isActive === false);
                            if (!canMutateModel) {
                                responseData = { success: false, error: `Mutation '${model}.${method}' is not permitted in read bridge` };
                                break;
                            }
                        }
                        if (user.role !== 'ADMIN' && !user.permViewCostPrice && containsSensitiveQueryField(queryArgs, 'costPrice')) {
                            throw fail('Permission Denied: Cost price queries are not permitted.', 403);
                        }
                        if (model === 'user' && user.role !== 'ADMIN' && !user.permManageUsers &&
                            (!['findUnique', 'findFirst'].includes(method) || queryArgs?.where?.id !== user.id)) {
                            throw fail('Permission Denied: User access is not permitted.', 403);
                        }
                        let prevCustomer = null;
                        if (model === 'customer' && ['update', 'upsert', 'delete'].includes(method) && queryArgs?.where) {
                            prevCustomer = await prisma.customer.findUnique({ where: queryArgs.where }).catch(() => null);
                        }
                        const resData = await prisma[model][method](queryArgs);
                        if (isMutation && resData) {
                            try {
                                const ah = loadTypeScriptModule(path.resolve(__dirname, './audit.helper.ts'));
                                if (model === 'customer') {
                                    if (method === 'create' || (method === 'upsert' && !prevCustomer)) {
                                        await ah.writeAuditLog(prisma, {
                                            action: 'CUSTOMER_CREATE',
                                            userId: user.id,
                                            summary: `New customer registered: "${resData.name}" (${resData.phone || 'No phone'})`,
                                            entity: { kind: 'Customer', id: resData.id, label: resData.name, code: resData.phone || undefined },
                                        }).catch(() => {});
                                    } else if (method === 'update' || (method === 'upsert' && prevCustomer)) {
                                        await ah.writeAuditLog(prisma, {
                                            action: 'CUSTOMER_UPDATE',
                                            userId: user.id,
                                            summary: `Customer profile updated: "${prevCustomer?.name || resData.name}" → "${resData.name}"`,
                                            entity: { kind: 'Customer', id: resData.id, label: resData.name, code: resData.phone || undefined },
                                        }).catch(() => {});
                                    } else if (method === 'delete') {
                                        await ah.writeAuditLog(prisma, {
                                            action: 'CUSTOMER_DELETE',
                                            userId: user.id,
                                            summary: `Customer profile deleted: "${prevCustomer?.name || resData.name || 'Customer'}"`,
                                        }).catch(() => {});
                                    }
                                } else if (['product', 'productVariant'].includes(model)) {
                                    await ah.writeAuditLog(prisma, {
                                        action: 'PRODUCT_DELETE',
                                        userId: user.id,
                                        summary: `Deactivated ${model}`,
                                    }).catch(() => {});
                                } else if (model === 'category') {
                                    await ah.writeAuditLog(prisma, {
                                        action: method === 'create' ? 'CATEGORY_CREATE' : method === 'delete' ? 'CATEGORY_DELETE' : 'CATEGORY_UPDATE',
                                        userId: user.id,
                                        summary: `${method === 'create' ? 'Created' : method === 'delete' ? 'Deleted' : 'Renamed'} category "${resData.name || queryArgs?.data?.name || 'Category'}"`,
                                    }).catch(() => {});
                                }
                            } catch {}
                        }
                        responseData = { success: true, data: resData };
                        break;
                    }

                    case 'sales:getNextBillNo': {
                        const datePrefix = args?.dateStr || new Date().toISOString().slice(0, 10).replace(/-/g, '');
                        const latest = await prisma.sale.findFirst({
                            where: { billNo: { startsWith: datePrefix } },
                            orderBy: { createdAt: 'desc' },
                        });
                        let nextSeq = 1;
                        if (latest?.billNo) {
                            const parts = latest.billNo.split('-');
                            const lastNum = parseInt(parts[parts.length - 1], 10);
                            if (!isNaN(lastNum)) nextSeq = lastNum + 1;
                        }
                        responseData = { success: true, data: `${datePrefix}-${String(nextSeq).padStart(4, '0')}` };
                        break;
                    }

                    case 'sales:getSaleById': {
                        const sale = await prisma.sale.findUnique({
                            where: { id: args?.saleId },
                            include: { items: true, customer: true, payments: true },
                        });
                        responseData = { success: true, data: sale };
                        break;
                    }

                    case 'sales:canResumeActiveSession': {
                        const sale = await prisma.sale.findUnique({
                            where: { id: args?.saleId },
                            include: { exchanges: { select: { id: true } }, refunds: { select: { id: true } }, payments: true },
                        });
                        if (!sale) {
                            responseData = { success: true, data: { canResume: false, reason: 'Saved bill no longer exists.' } };
                            break;
                        }
                        const saleEdit = loadTypeScriptModule(path.resolve(__dirname, '../src/lib/saleEdit.ts'));
                        const saleDate = sale.actualSaleDate || sale.createdAt;
                        if (!saleEdit.isSameLocalBusinessDay(saleDate)) {
                            responseData = { success: true, data: { canResume: false, reason: `Saved bill #${sale.billNo} is from another business day.` } };
                            break;
                        }
                        const lockReason = saleEdit.getSaleEditLockReason(sale);
                        if (lockReason) {
                            responseData = { success: true, data: { canResume: false, reason: lockReason } };
                            break;
                        }
                        const date = saleDate instanceof Date ? saleDate : new Date(saleDate);
                        const dayStart = new Date(date);
                        dayStart.setHours(0, 0, 0, 0);
                        const nextDay = new Date(dayStart);
                        nextDay.setDate(nextDay.getDate() + 1);
                        const candidates = await prisma.sale.findMany({
                            where: {
                                createdAt: { gt: sale.createdAt },
                                OR: [
                                    { actualSaleDate: { gte: dayStart, lt: nextDay } },
                                    { actualSaleDate: null, createdAt: { gte: dayStart, lt: nextDay } },
                                ],
                            },
                            select: { id: true, billNo: true, createdAt: true, actualSaleDate: true },
                            orderBy: { createdAt: 'desc' },
                        });
                        const laterSale = candidates.find(candidate => saleEdit.hasLaterSaleOnBusinessDay(sale, [candidate]));
                        responseData = laterSale
                            ? { success: true, data: { canResume: false, reason: `A newer bill (#${laterSale.billNo}) already exists. Starting a fresh bill to protect the saved sale.` } }
                            : { success: true, data: { canResume: true } };
                        break;
                    }

                    case 'sales:updateCustomer': {
                        const { saleId, customerName, customerPhone } = args || {};
                        if (!saleId) {
                            responseData = { success: false, error: 'Sale ID is required.' };
                            break;
                        }
                        const sale = await prisma.sale.findUnique({ where: { id: saleId } });
                        if (!sale) {
                            responseData = { success: false, error: 'Sale not found.' };
                            break;
                        }
                        const rawPhone = (customerPhone || '').trim();
                        const digits = rawPhone.replace(/\D/g, '');
                        if (rawPhone && digits.length < 10) {
                            responseData = { success: false, error: 'Customer phone number must be at least 10 digits.' };
                            break;
                        }
                        const validPhone = digits.length >= 10 ? rawPhone : null;
                        const cleanName = (customerName || '').trim();
                        const isWalkIn = !cleanName || cleanName.toLowerCase() === 'walk-in customer' || cleanName.toLowerCase() === 'walk-in';
                        const finalName = isWalkIn ? (validPhone ? `Customer ${validPhone}` : 'Walk-in Customer') : cleanName;

                        const updatedSale = await prisma.sale.update({
                            where: { id: saleId },
                            data: {
                                customerName: finalName,
                                customerPhone: validPhone
                            },
                            include: { items: true, payments: true }
                        });
                        if (validPhone) {
                            try {
                                const existing = await prisma.customer.findUnique({ where: { phone: validPhone } });
                                if (!existing) {
                                    await prisma.customer.create({ data: { name: finalName, phone: validPhone, isSynced: false } });
                                } else if (finalName && !isWalkIn && existing.name.startsWith('Customer ')) {
                                    await prisma.customer.update({ where: { phone: validPhone }, data: { name: finalName } });
                                }
                            } catch {}
                        }
                        responseData = { success: true, data: updatedSale };
                        break;
                    }

                    case 'register:get-current': {
                        const current = await prisma.cashRegister.findFirst({
                            where: { status: 'OPEN' },
                            orderBy: { openedAt: 'desc' },
                            include: { transactions: true },
                        });
                        responseData = { success: true, data: current };
                        break;
                    }

                    case 'register:get-history': {
                        const history = await prisma.cashRegister.findMany({
                            orderBy: { openedAt: 'desc' },
                            take: args?.limit || 20,
                            include: { transactions: true },
                        });
                        responseData = { success: true, data: history };
                        break;
                    }

                    case 'creditNotes:list': {
                        const data = await getCreditNoteService().listCreditNotes(prisma, args);
                        responseData = { success: true, data };
                        break;
                    }

                    case 'creditNotes:getByCode': {
                        const data = await getCreditNoteService().getCreditNoteByCode(prisma, args?.code);
                        responseData = { success: true, data };
                        break;
                    }

                    case 'creditNotes:getActiveForCustomer': {
                        const data = await getCreditNoteService().getActiveCreditsForCustomer(prisma, args?.phone);
                        responseData = { success: true, data };
                        break;
                    }

                    case 'creditNotes:issue': {
                        const data = await getCreditNoteService().issueCreditNote(prisma, args, user);
                        responseData = { success: true, data };
                        break;
                    }

                    case 'creditNotes:cancel': {
                        const data = await getCreditNoteService().cancelCreditNote(prisma, args?.id, args?.reason, user);
                        responseData = { success: true, data };
                        break;
                    }

                    case 'messaging:sendInvoice': {
                        let config = {
                            enabled: true,
                            autoSend: false,
                            defaultChannel: 'WHATSAPP_FIRST',
                            includeStoreCredit: true,
                            includeShopDetails: true,
                            defaultCountryCode: '91',
                            whatsappProvider: 'DIRECT',
                            smsProvider: 'DIRECT',
                        };
                        try {
                            const row = await prisma.setting.findUnique({ where: { key: 'MESSAGING_CONFIG' } });
                            if (row?.value) config = { ...config, ...JSON.parse(row.value) };
                        } catch {}
                        let enrichedArgs = args;
                        if (config.includeReviewLink !== false && !args?.reviewUrl) {
                            try {
                                const shopRow = await prisma.setting.findUnique({ where: { key: 'SHOP_SETTINGS' } });
                                if (shopRow?.value) {
                                    const parsedShop = JSON.parse(shopRow.value);
                                    if (typeof parsedShop?.reviewUrl === 'string' && parsedShop.reviewUrl.trim()) {
                                        enrichedArgs = { ...args, reviewUrl: parsedShop.reviewUrl.trim() };
                                    }
                                }
                            } catch {}
                        }
                        const result = await getMessagingService().sendInvoiceMessage(prisma, enrichedArgs, config);
                        responseData = { success: result.success, data: result, error: result.error };
                        break;
                    }

                    case 'messaging:sendStoreCredit': {
                        let config = {
                            enabled: true,
                            autoSend: false,
                            defaultChannel: 'WHATSAPP_FIRST',
                            includeStoreCredit: true,
                            includeShopDetails: true,
                            defaultCountryCode: '91',
                            whatsappProvider: 'DIRECT',
                            smsProvider: 'DIRECT',
                        };
                        try {
                            const row = await prisma.setting.findUnique({ where: { key: 'MESSAGING_CONFIG' } });
                            if (row?.value) config = { ...config, ...JSON.parse(row.value) };
                        } catch {}
                        const result = await getMessagingService().sendStoreCreditMessage(prisma, args, config);
                        responseData = { success: result.success, data: result, error: result.error };
                        break;
                    }

                    case 'messaging:getLogs': {
                        const data = await getMessagingService().getMessageLogs(prisma, args);
                        responseData = { success: true, data };
                        break;
                    }

                    case 'customer:updateWhatsAppStatus': {
                        await getMessagingService().updateCustomerWhatsAppStatus(prisma, args?.phone, args?.hasWhatsApp);
                        responseData = { success: true };
                        break;
                    }

                    case 'audit:logExport': {
                        try {
                            const ah = loadTypeScriptModule(path.resolve(__dirname, './audit.helper.ts'));
                            const src = String(args?.source || 'POS').slice(0, 80);
                            const fmt = String(args?.format || 'CSV').slice(0, 20);
                            await ah.writeAuditLog(prisma, {
                                action: 'REPORT_GENERATED',
                                type: 'REPORT_EXPORT',
                                category: 'system',
                                userId: user.id,
                                source: src,
                                summary: `Exported ${fmt} report from ${src}${typeof args?.recordCount === 'number' ? ` (${args.recordCount} rows)` : ''}`,
                                metrics: { format: fmt, ...(typeof args?.recordCount === 'number' ? { recordCount: args.recordCount } : {}) },
                            }).catch(() => {});
                        } catch {}
                        responseData = { success: true };
                        break;
                    }

                    case 'app:openExternal': {
                        // In browser/dev mode, open url in window or notify
                        responseData = { success: true };
                        break;
                    }

                    default:
                        responseData = { success: false, error: `Unsupported channel: ${channel}` };
                }

                res.statusCode = 200;
                res.end(JSON.stringify(maskSessionResult(responseData, user)));
            } catch (err) {
                res.statusCode = err.statusCode || 500;
                res.end(JSON.stringify({ success: false, error: err.message || 'Internal server error' }));
            }
        });
    };
}

module.exports = {
    createDevBridgeHandler,
};

