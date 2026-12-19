import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

let scheduledShutdownAt = 0;

export function getPowerStatus() {
    const now = Date.now();
    if (scheduledShutdownAt && scheduledShutdownAt <= now) {
        scheduledShutdownAt = 0;
    }
    return {
        ok: true,
        supported: process.platform === 'win32',
        platform: process.platform,
        scheduledShutdownAt: scheduledShutdownAt || null,
        remainingSeconds: scheduledShutdownAt ? Math.max(0, Math.round((scheduledShutdownAt - now) / 1000)) : 0,
    };
}

function scheduleWindowsSleep() {
    const ps = 'Start-Sleep -Seconds 2; Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::Suspend, $false, $false)';
    const child = spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], {
        detached: true,
        stdio: 'ignore',
    });
    child.unref();
}

export async function executePowerAction({ action, minutes = 30 } = {}) {
    if (process.platform !== 'win32') {
        return {
            ok: false,
            supported: false,
            error: '当前运行环境不是 Windows 电脑，不支持电源遥控',
        };
    }

    const act = String(action || '').trim().toLowerCase();

    if (act === 'shutdown_now') {
        const delaySec = 30;
        await execFileAsync('shutdown.exe', ['/a']).catch(() => {});
        await execFileAsync('shutdown.exe', ['/s', '/t', String(delaySec), '/c', '回声绘境：即将关机（30 秒缓冲）']);
        scheduledShutdownAt = Date.now() + delaySec * 1000;
        return {
            ...getPowerStatus(),
            action: act,
            message: '电脑将在 30 秒后关机，期间随时可点击「取消关机」',
        };
    }

    if (act === 'shutdown_delay') {
        const mins = Math.max(1, Math.min(720, Math.round(Number(minutes) || 30)));
        const delaySec = mins * 60;
        await execFileAsync('shutdown.exe', ['/a']).catch(() => {});
        await execFileAsync('shutdown.exe', ['/s', '/t', String(delaySec), '/c', `回声绘境：将在 ${mins} 分钟后关机`]);
        scheduledShutdownAt = Date.now() + delaySec * 1000;
        return {
            ...getPowerStatus(),
            action: act,
            minutes: mins,
            message: `已设定 ${mins} 分钟后自动关机`,
        };
    }

    if (act === 'cancel') {
        try {
            await execFileAsync('shutdown.exe', ['/a']);
            scheduledShutdownAt = 0;
            return {
                ...getPowerStatus(),
                action: act,
                message: '已取消定时关机',
            };
        } catch {
            scheduledShutdownAt = 0;
            return {
                ...getPowerStatus(),
                action: act,
                message: '当前没有正在倒计时的关机任务',
            };
        }
    }

    if (act === 'sleep') {
        scheduledShutdownAt = 0;
        scheduleWindowsSleep();
        return {
            ...getPowerStatus(),
            action: act,
            message: '电脑即将在 2 秒后进入睡眠',
        };
    }

    throw new Error(`不支持的电源操作：${act || '(空)'}`);
}
