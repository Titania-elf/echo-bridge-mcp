#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER_JS="$SCRIPT_DIR/src/server.mjs"
CONFIG_FILE="$SCRIPT_DIR/.st-root"
SECRET_FILE="$SCRIPT_DIR/.mcp-secret"
TUNNEL_CONFIG_FILE="$SCRIPT_DIR/.mcp-tunnel.env"
PORT="${PORT:-3789}"
RESET_CONFIG=0
RECONFIG_TUNNEL=0
CLI_ROOT=""
ALLOW_SHELL_CLI=0
CLI_MODE=""
SETUP_GITHUB_ONLY=0
SHOW_HELP=0
DO_UPDATE=0

while [[ $# -gt 0 ]]; do
    case "$1" in
        --root)
            CLI_ROOT="${2:-}"
            shift 2
            ;;
        --mode)
            CLI_MODE="${2:-}"
            shift 2
            ;;
        --allow-shell)
            ALLOW_SHELL_CLI=1
            shift
            ;;
        --port)
            PORT="${2:-3789}"
            shift 2
            ;;
        --reset|reset)
            RESET_CONFIG=1
            RECONFIG_TUNNEL=1
            shift
            ;;
        --tunnel|--config|config)
            RECONFIG_TUNNEL=1
            shift
            ;;
        --github|github)
            SETUP_GITHUB_ONLY=1
            shift
            ;;
        --update|update)
            DO_UPDATE=1
            shift
            ;;
        --help|-h|help)
            SHOW_HELP=1
            shift
            ;;
        *)
            shift
            ;;
    esac
done

echo ""
print_commands_cheatsheet() {
    echo "--------------------------------------------"
    echo "  常用快捷命令（在 Termux 任意位置直接输入）："
    echo "    echo-bridge             直接启动回声之桥"
    echo "    echo-bridge --config    切换公网隧道 / 切换三档权限模式"
    echo "    echo-bridge --github    打开 GitHub 免密推送一键向导"
    echo "    echo-bridge --update    一键更新到最新版本"
    echo "    echo-bridge --reset     重新选择酒馆目录与全部配置"
    echo "    echo-bridge --help      查看本命令速查表"
    echo "  （不带 -- 也可以，例如直接输：echo-bridge update）"
    echo "--------------------------------------------"
}

if [[ "$SHOW_HELP" -eq 1 ]]; then
    echo ""
    echo "回声之桥 · Echo Bridge MCP 快捷命令速查"
    print_commands_cheatsheet
    echo "  临时指定模式：echo-bridge --mode creator | dev | full"
    echo ""
    exit 0
fi

if [[ "$DO_UPDATE" -eq 1 ]]; then
    echo ""
    echo "[回声之桥] 正在拉取最新版本 …"
    if ! command -v git >/dev/null 2>&1; then
        echo "错误：未检测到 git，请先运行 pkg install -y git。"
        exit 1
    fi
    if git -C "$SCRIPT_DIR" pull --ff-only; then
        chmod +x "$SCRIPT_DIR/start-termux.sh" 2>/dev/null || true
        echo "✓ 更新完成！直接输入 echo-bridge 即可启动最新版。"
    else
        echo "⚠ 自动更新失败，请检查网络连接或本地是否有未提交修改。"
        exit 1
    fi
    echo ""
    exit 0
fi
echo "============================================"
echo "   回声之桥 · Echo Bridge MCP 一键启动 (Termux)"
print_commands_cheatsheet() {
    echo "--------------------------------------------"
    echo "  常用快捷命令（在 Termux 任意位置直接输入）："
    echo "    echo-bridge             直接启动回声之桥"
    echo "    echo-bridge --config    切换公网隧道 / 切换三档权限模式"
    echo "    echo-bridge --github    打开 GitHub 免密推送一键向导"
    echo "    echo-bridge --update    一键更新到最新版本"
    echo "    echo-bridge --reset     重新选择酒馆目录与全部配置"
    echo "    echo-bridge --help      查看本命令速查表"
    echo "  （不带 -- 也可以，例如直接输：echo-bridge update）"
    echo "--------------------------------------------"
}

if [[ "$SHOW_HELP" -eq 1 ]]; then
    echo ""
    echo "回声之桥 · Echo Bridge MCP 快捷命令速查"
    print_commands_cheatsheet
    echo "  临时指定模式：echo-bridge --mode creator | dev | full"
    echo ""
    exit 0
fi

if [[ "$DO_UPDATE" -eq 1 ]]; then
    echo ""
    echo "[回声之桥] 正在拉取最新版本 …"
    if ! command -v git >/dev/null 2>&1; then
        echo "错误：未检测到 git，请先运行 pkg install -y git。"
        exit 1
    fi
    if git -C "$SCRIPT_DIR" pull --ff-only; then
        chmod +x "$SCRIPT_DIR/start-termux.sh" 2>/dev/null || true
        echo "✓ 更新完成！直接输入 echo-bridge 即可启动最新版。"
    else
        echo "⚠ 自动更新失败，请检查网络连接或本地是否有未提交修改。"
        exit 1
    fi
    echo ""
    exit 0
fi
echo "============================================"
echo ""

# 掩码读取密钥：每输入/粘贴 1 个字符回显 * 号（支持退格删除，既防截屏又避免误以为没粘贴）
read_secret() {
    local __var="$1"
    local __prompt="$2"
    local __val=""
    local __ch=""
    printf '%s' "$__prompt"
    while IFS= read -r -s -n 1 __ch; do
        if [[ -z "$__ch" || "$__ch" == $'\r' || "$__ch" == $'\n' ]]; then
            break
        elif [[ "$__ch" == $'\177' || "$__ch" == $'\b' ]]; then
            if [[ -n "$__val" ]]; then
                __val="${__val%?}"
                printf '\b \b'
            fi
        else
            __val+="$__ch"
            printf '*'
        fi
    done
    printf '\n'
    __val="$(printf '%s' "$__val" | tr -d '[:space:]')"
    printf -v "$__var" '%s' "$__val"
}
# 1. 自动检查并安装依赖（Node.js / cloudflared）
ensure_pkg() {
    local cmd="$1"
    local pkg_name="$2"
    if command -v "$cmd" >/dev/null 2>&1; then
        return 0
    fi
    if command -v pkg >/dev/null 2>&1; then
        echo "[1/4] 正在自动安装 $pkg_name …"
        pkg install -y "$pkg_name"
    else
        echo "错误：未找到命令 '$cmd'，请先手动安装 $pkg_name 后重试。"
        exit 1
    fi
}

ensure_pkg node nodejs

# 纯小白 GitHub 免密推送一键向导（支持 --github 单独调用）
setup_github_wizard() {
    ensure_pkg git git
    echo ""
    print_commands_cheatsheet() {
    echo "--------------------------------------------"
    echo "  常用快捷命令（在 Termux 任意位置直接输入）："
    echo "    echo-bridge             直接启动回声之桥"
    echo "    echo-bridge --config    切换公网隧道 / 切换三档权限模式"
    echo "    echo-bridge --github    打开 GitHub 免密推送一键向导"
    echo "    echo-bridge --update    一键更新到最新版本"
    echo "    echo-bridge --reset     重新选择酒馆目录与全部配置"
    echo "    echo-bridge --help      查看本命令速查表"
    echo "  （不带 -- 也可以，例如直接输：echo-bridge update）"
    echo "--------------------------------------------"
}

if [[ "$SHOW_HELP" -eq 1 ]]; then
    echo ""
    echo "回声之桥 · Echo Bridge MCP 快捷命令速查"
    print_commands_cheatsheet
    echo "  临时指定模式：echo-bridge --mode creator | dev | full"
    echo ""
    exit 0
fi

if [[ "$DO_UPDATE" -eq 1 ]]; then
    echo ""
    echo "[回声之桥] 正在拉取最新版本 …"
    if ! command -v git >/dev/null 2>&1; then
        echo "错误：未检测到 git，请先运行 pkg install -y git。"
        exit 1
    fi
    if git -C "$SCRIPT_DIR" pull --ff-only; then
        chmod +x "$SCRIPT_DIR/start-termux.sh" 2>/dev/null || true
        echo "✓ 更新完成！直接输入 echo-bridge 即可启动最新版。"
    else
        echo "⚠ 自动更新失败，请检查网络连接或本地是否有未提交修改。"
        exit 1
    fi
    echo ""
    exit 0
fi
echo "============================================"
    echo "   GitHub 免密推送一键配置（纯复制粘贴向导）"
    print_commands_cheatsheet() {
    echo "--------------------------------------------"
    echo "  常用快捷命令（在 Termux 任意位置直接输入）："
    echo "    echo-bridge             直接启动回声之桥"
    echo "    echo-bridge --config    切换公网隧道 / 切换三档权限模式"
    echo "    echo-bridge --github    打开 GitHub 免密推送一键向导"
    echo "    echo-bridge --update    一键更新到最新版本"
    echo "    echo-bridge --reset     重新选择酒馆目录与全部配置"
    echo "    echo-bridge --help      查看本命令速查表"
    echo "  （不带 -- 也可以，例如直接输：echo-bridge update）"
    echo "--------------------------------------------"
}

if [[ "$SHOW_HELP" -eq 1 ]]; then
    echo ""
    echo "回声之桥 · Echo Bridge MCP 快捷命令速查"
    print_commands_cheatsheet
    echo "  临时指定模式：echo-bridge --mode creator | dev | full"
    echo ""
    exit 0
fi

if [[ "$DO_UPDATE" -eq 1 ]]; then
    echo ""
    echo "[回声之桥] 正在拉取最新版本 …"
    if ! command -v git >/dev/null 2>&1; then
        echo "错误：未检测到 git，请先运行 pkg install -y git。"
        exit 1
    fi
    if git -C "$SCRIPT_DIR" pull --ff-only; then
        chmod +x "$SCRIPT_DIR/start-termux.sh" 2>/dev/null || true
        echo "✓ 更新完成！直接输入 echo-bridge 即可启动最新版。"
    else
        echo "⚠ 自动更新失败，请检查网络连接或本地是否有未提交修改。"
        exit 1
    fi
    echo ""
    exit 0
fi
echo "============================================"
    echo "配置后，网页端 AI 就能直接帮你把搓好的插件提交并推送到你的 GitHub 仓库。"
    echo ""
    echo "请选择配置方式："
    echo "  1. HTTPS 密钥方式（最推荐：纯复制粘贴，不怕手机网络封 SSH 22 端口）"
    echo "  2. SSH 公钥方式（自动生成密钥，复制到 GitHub 即可）"
    echo "  0. 暂不配置（以后随时可输入 echo-bridge --github 重新打开）"
    read -r -p "请输入编号 [0-2]（默认 1）：" gh_mode
    gh_mode="${gh_mode:-1}"
    [[ "$gh_mode" == "0" ]] && return 0

    local cur_name cur_email gh_user gh_email
    cur_name="$(git config --global user.name 2>/dev/null || true)"
    cur_email="$(git config --global user.email 2>/dev/null || true)"

    read -r -p "① 请输入你的 GitHub 用户名（例如 Titania-elf${cur_name:+，回车沿用 $cur_name}）：" gh_user
    gh_user="$(printf '%s' "${gh_user:-$cur_name}" | tr -d '[:space:]')"
    if [[ -z "$gh_user" ]]; then
        echo "  已取消：未输入 GitHub 用户名。"
        return 0
    fi

    local default_email="${cur_email:-${gh_user}@users.noreply.github.com}"
    read -r -p "② 请输入 Git 提交邮箱（直接回车默认使用 ${default_email}）：" gh_email
    gh_email="$(printf '%s' "${gh_email:-$default_email}" | tr -d '[:space:]')"

    git config --global user.name "$gh_user"
    git config --global user.email "$gh_email"
    echo "  ✓ 已保存 Git 身份：$gh_user <$gh_email>"

    if [[ "$gh_mode" == "1" ]]; then
        echo ""
        echo "③ 请在手机浏览器打开下面这个【已自动填好权限】的链接："
        echo "   https://github.com/settings/tokens/new?description=Echo-Bridge-MCP-Termux&scopes=repo"
        echo ""
        echo "   操作步骤（只需 3 下点击）："
        echo "   - 登录 GitHub（链接已自动帮你勾选好 repo 仓库推送权限）"
        echo "   - Expiration（有效期）建议选 90 days（定期轮换更安全；有重要私有库也可用 Fine-grained token 仅授权单个仓库）"
        echo "   - 滑到页面最底部，点绿色按钮 [Generate token]，复制 ghp_ 开头的密钥"
        echo ""
        read_secret gh_token "④ 请粘贴 GitHub Token（以 * 号显示防截屏，粘贴后回车）："
        if [[ -z "$gh_token" ]]; then
            echo "  未输入 Token，已跳过免密保存。"
            return 0
        fi
        git config --global credential.helper store
        local cred_file="$HOME/.git-credentials"
        touch "$cred_file"
        chmod 600 "$cred_file" 2>/dev/null || true
        grep -v '@github\.com$' "$cred_file" > "${cred_file}.tmp" 2>/dev/null || true
        printf 'https://%s:%s@github.com\n' "$gh_user" "$gh_token" >> "${cred_file}.tmp"
        mv "${cred_file}.tmp" "$cred_file"
        chmod 600 "$cred_file" 2>/dev/null || true
        echo "  ✓ 已写入免密凭证（权限 600）：$cred_file"
        if command -v curl >/dev/null 2>&1; then
            echo "  正在联网验证 Token 有效性 …"
            local login_check
            login_check="$(curl -fsS --max-time 10 -H "Authorization: token $gh_token" -H "Accept: application/vnd.github+json" https://api.github.com/user 2>/dev/null | sed -n 's/.*"login"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1 || true)"
            if [[ -n "$login_check" ]]; then
                echo "  ✓ GitHub 验证通过！当前登录账号：$login_check"
            else
                echo "  ⚠ 暂时无法连通 GitHub API（可能是网络/代理原因），凭证已保存，推送时会自动生效。"
            fi
        fi
    elif [[ "$gh_mode" == "2" ]]; then
        ensure_pkg ssh-keygen openssh
        mkdir -p "$HOME/.ssh"
        chmod 700 "$HOME/.ssh" 2>/dev/null || true
        local key_file="$HOME/.ssh/id_ed25519"
        if [[ ! -f "$key_file" ]]; then
            ssh-keygen -t ed25519 -C "$gh_email" -f "$key_file" -N "" >/dev/null
            echo "  ✓ 已自动生成新的 SSH 密钥。"
        else
            echo "  ✓ 检测到已有 SSH 密钥：$key_file"
        fi
        echo ""
        echo "③ 请复制下面一整行公钥内容："
        echo "--------------------------------------------"
        cat "${key_file}.pub"
        echo "--------------------------------------------"
        echo "④ 在浏览器打开：https://github.com/settings/ssh/new"
        echo "   Title 随便填（如 Termux），Key 粘贴上面那整行，点绿色按钮 [Add SSH key]。"
        read -r -p "粘贴并保存完成后，按回车测试连接（或输入 s 跳过测试）：" ssh_go
        if [[ "$ssh_go" != "s" && "$ssh_go" != "S" ]]; then
            ssh -o StrictHostKeyChecking=accept-new -T git@github.com 2>&1 || true
        fi
    fi
    echo ""
    echo "  ★ GitHub 配置完成！现在可以让网页 AI 直接调用 st_git_commit_push 推送插件了。"
    echo "  安全提示：日常请保持「开发者模式 (dev)」，避免开启 full 模式以免任意命令读取本机凭证。"
    echo ""
}

if [[ "$SETUP_GITHUB_ONLY" -eq 1 ]]; then
    setup_github_wizard
    exit 0
fi

# 读取或引导配置三档隧道模式（保存在 .mcp-tunnel.env）
TUNNEL_MODE=""
NGROK_AUTHTOKEN=""
NGROK_DOMAIN=""
CF_TUNNEL_TOKEN=""
CF_PUBLIC_URL=""
ECHO_MODE=""
ECHO_ALLOW_SHELL="0"

if [[ "$RECONFIG_TUNNEL" -eq 0 && -f "$TUNNEL_CONFIG_FILE" ]]; then
    # shellcheck disable=SC1090
    source "$TUNNEL_CONFIG_FILE"
fi

if [[ -z "$TUNNEL_MODE" ]]; then
    echo "请选择公网隧道模式（只需选一次，以后可用 echo-bridge --config 修改）："
    echo "  1. Cloudflare 临时隧道（免注册即用，但重启会换网址）"
    echo "  2. ngrok 免费静态域名（推荐无域名用户：免费送 1 个永久不变网址）"
    echo "  3. Cloudflare 固定隧道（自有域名用户：永久不变网址 + 无限流量）"
    while true; do
        read -r -p "请输入编号 [1-3]（默认 1）：" t_choice
        t_choice="${t_choice:-1}"
        case "$t_choice" in
            1)
                TUNNEL_MODE="cf-quick"
                break
                ;;
            2)
                TUNNEL_MODE="ngrok"
                echo "  提示：登录 dashboard.ngrok.com 免费获取 Authtoken 和 1 个静态域名（如 xxx.ngrok-free.app）"
                read_secret NGROK_AUTHTOKEN "  请粘贴 NGROK_AUTHTOKEN（以 * 号显示，粘贴后回车）："
                read -r -p "  请粘贴你的静态域名（不含 https://）：" NGROK_DOMAIN
                NGROK_DOMAIN="$(printf '%s' "$NGROK_DOMAIN" | tr -d '[:space:]')"
                NGROK_DOMAIN="${NGROK_DOMAIN#https://}"; NGROK_DOMAIN="${NGROK_DOMAIN#http://}"; NGROK_DOMAIN="${NGROK_DOMAIN%/}"
                break
                ;;
            3)
                TUNNEL_MODE="cf-named"
                echo "  提示：在 Cloudflare Zero Trust -> Tunnels 创建固定隧道并指向 http://127.0.0.1:$PORT"
                read_secret CF_TUNNEL_TOKEN "  请粘贴 Cloudflare Tunnel Token（以 * 号显示，粘贴后回车）："
                read -r -p "  请粘贴绑定的固定域名（如 https://mcp.example.com）：" CF_PUBLIC_URL
                CF_PUBLIC_URL="$(printf '%s' "$CF_PUBLIC_URL" | tr -d '[:space:]')"
                CF_PUBLIC_URL="${CF_PUBLIC_URL%/}"
                [[ "$CF_PUBLIC_URL" != http* ]] && CF_PUBLIC_URL="https://$CF_PUBLIC_URL"
                break
                ;;
            *)
                echo "输入无效，请输入 1、2 或 3。"
                ;;
        esac
    done
    echo ""
    echo "请选择权限模式（随时可用 echo-bridge --config 切换）："
    echo "  1. 创作模式（24 个工具）— 仅世界书 / 角色卡 / 预设 / 主题美化，不开放源码与命令（最安全）"
    echo "  2. 开发者模式（33 个工具，推荐）— 创作 + 读酒馆源码 / 搓插件 / 自动快照回滚 / 安全插件 Git 推送"
    echo "  3. 全权限模式（34 个工具）— 开发者模式 + 高阶自定义 Shell 终端（仅建议进阶用户开启）"
    while true; do
        read -r -p "请输入模式编号 [1-3]（默认 2）：" m_choice
        m_choice="${m_choice:-2}"
        case "$m_choice" in
            1) ECHO_MODE="creator"; ECHO_ALLOW_SHELL="0"; break ;;
            2) ECHO_MODE="dev"; ECHO_ALLOW_SHELL="0"; break ;;
            3) ECHO_MODE="full"; ECHO_ALLOW_SHELL="1"; break ;;
            *) echo "输入无效，请输入 1、2 或 3。" ;;
        esac
    done
    cat > "$TUNNEL_CONFIG_FILE" <<EOF
TUNNEL_MODE='$TUNNEL_MODE'
NGROK_AUTHTOKEN='$NGROK_AUTHTOKEN'
NGROK_DOMAIN='$NGROK_DOMAIN'
CF_TUNNEL_TOKEN='$CF_TUNNEL_TOKEN'
CF_PUBLIC_URL='$CF_PUBLIC_URL'
EOF
    chmod 600 "$TUNNEL_CONFIG_FILE" 2>/dev/null || true
    if [[ "$ECHO_MODE" != "creator" ]]; then
        echo ""
        read -r -p "是否现在顺便配置 GitHub 免密推送（方便网页 AI 直接推送新插件）？[y/N]：" want_gh
        if [[ "$want_gh" == "y" || "$want_gh" == "Y" ]]; then
            setup_github_wizard
        else
            echo "  提示：以后随时可运行 echo-bridge --github 打开 GitHub 一键配置向导。"
        fi
    fi
fi

if [[ "$TUNNEL_MODE" == "ngrok" ]]; then
    if ! command -v ngrok >/dev/null 2>&1; then
        echo "错误：未检测到 ngrok 命令。请先安装 ngrok（或运行 echo-bridge --config 切换回 Cloudflare 隧道）。"
        exit 1
    fi
    # Android Termux 没有 /etc/resolv.conf，Linux 版 ngrok 校验证书 CRL 会连 [::1]:53 失败，需要 proot 挂载 resolv.conf
    if [[ ! -f /etc/resolv.conf && -f "${PREFIX:-}/etc/resolv.conf" ]]; then
        ensure_pkg proot proot
    fi
    if [[ -n "$NGROK_AUTHTOKEN" ]]; then
        ngrok config add-authtoken "$NGROK_AUTHTOKEN" >/dev/null 2>&1 || true
    fi
    # 修复 Android Termux 下 Go 二进制找不到 /etc/resolv.conf 导致连 [::1]:53 失败的问题（兼容 v2/v3 ngrok.yml）
    NGROK_CFG="$HOME/.config/ngrok/ngrok.yml"
    if [[ -f "$NGROK_CFG" ]]; then
        node -e '
            const fs = require("fs");
            const p = process.argv[1];
            let s = fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");
            s = s.replace(/\n?[ \t]*dns_resolver_ips:\n(?:[ \t]+-[^\n]*\n?)*/g, "\n");
            if (/^agent:\s*$/m.test(s)) {
                s = s.replace(/^agent:\s*$/m, "agent:\n    dns_resolver_ips:\n        - 1.1.1.1\n        - 8.8.8.8");
            } else {
                s = s.trimEnd() + "\ndns_resolver_ips:\n  - 1.1.1.1\n  - 8.8.8.8\n";
            }
            fs.writeFileSync(p, s.trimEnd() + "\n", "utf8");
        ' "$NGROK_CFG" 2>/dev/null || true
    fi
else
    ensure_pkg cloudflared cloudflared
fi

# 2. 自动注册快捷命令 echo-mcp（下次直接输 echo-mcp 即可启动）
SHORTCUT_INSTALLED=0
if [[ -n "${PREFIX:-}" && -d "$PREFIX/bin" && -w "$PREFIX/bin" ]]; then
    WRAPPER="$PREFIX/bin/echo-bridge"
    cat > "$WRAPPER" <<EOF
#!/usr/bin/env bash
exec bash "$SCRIPT_DIR/start-termux.sh" "\$@"
EOF
    chmod +x "$WRAPPER"
    SHORTCUT_INSTALLED=1
fi

# 3. 自动查找 SillyTavern 根目录
ST_ROOT=""
if [[ -n "$CLI_ROOT" ]]; then
    ST_ROOT="$CLI_ROOT"
elif [[ -n "${ST_ROOT_ENV:-}" ]]; then
    ST_ROOT="$ST_ROOT_ENV"
elif [[ "$RESET_CONFIG" -eq 0 && -f "$CONFIG_FILE" ]]; then
    SAVED_DIR="$(tr -d '\r\n' < "$CONFIG_FILE")"
    if [[ -d "$SAVED_DIR" ]]; then
        ST_ROOT="$SAVED_DIR"
    fi
fi

if [[ -z "$ST_ROOT" ]]; then
    echo "[2/4] 正在自动查找 SillyTavern 根目录 …"
    CANDIDATES=()
    add_candidate() {
        local dir="$1"
        [[ -d "$dir" && -d "$dir/data" ]] || return 0
        for existing in "${CANDIDATES[@]:-}"; do
            [[ "$existing" == "$dir" ]] && return 0
        done
        CANDIDATES+=("$dir")
    }
    for base in "$HOME/SillyTavern" "$HOME/sillytavern" "$HOME/ST" "$HOME/storage/shared/SillyTavern"; do
        add_candidate "$base"
    done
    if [[ ${#CANDIDATES[@]} -eq 0 ]]; then
        while IFS= read -r found; do
            add_candidate "$(dirname "$found")"
        done < <(find "$HOME" -maxdepth 5 -type f -name "server.js" -path "*SillyTavern*" 2>/dev/null | head -n 8)
    fi
    if [[ ${#CANDIDATES[@]} -eq 1 ]]; then
        ST_ROOT="${CANDIDATES[0]}"
        echo "  ✓ 已自动找到：$ST_ROOT"
    elif [[ ${#CANDIDATES[@]} -gt 1 ]]; then
        echo "  找到多个酒馆目录，请选择："
        for i in "${!CANDIDATES[@]}"; do
            echo "    $((i + 1)). ${CANDIDATES[$i]}"
        done
        read -r -p "请输入编号（默认 1）：" choice
        choice="${choice:-1}"
        ST_ROOT="${CANDIDATES[$((choice - 1))]}"
    else
        read -r -p "未自动检测到酒馆目录，请粘贴 SillyTavern 根目录完整路径：" ST_ROOT
        ST_ROOT="${ST_ROOT%\"}"; ST_ROOT="${ST_ROOT#\"}"
    fi
    if [[ -z "$ST_ROOT" || ! -d "$ST_ROOT" ]]; then
        echo "错误：目录不存在 -> $ST_ROOT"
        exit 1
    fi
    printf '%s\n' "$ST_ROOT" > "$CONFIG_FILE"
else
    echo "[2/4] 使用酒馆根目录：$ST_ROOT"
    echo "      （如需切换目录，下次可运行：echo-bridge --reset）"
fi

# 自动开启 Termux 唤醒锁防止切后台断连
if command -v termux-wake-lock >/dev/null 2>&1; then
    termux-wake-lock || true
fi

# 4. 启动本地 MCP 服务 + Cloudflare 公网隧道
MCP_PID=""
CF_PID=""
LOG_FILE="$(mktemp "${TMPDIR:-/tmp}/echo-mcp-cf.XXXXXX.log")"

cleanup() {
    echo ""
    echo "正在停止回声世界书 MCP 服务与隧道…"
    [[ -n "$CF_PID" ]] && kill "$CF_PID" 2>/dev/null || true
    [[ -n "$MCP_PID" ]] && kill "$MCP_PID" 2>/dev/null || true
    rm -f "$LOG_FILE" 2>/dev/null || true
    if command -v termux-wake-unlock >/dev/null 2>&1; then
        termux-wake-unlock || true
    fi
}
trap cleanup INT TERM EXIT

echo "[3/4] 正在启动本地世界书 MCP 服务（端口 $PORT）…"
RUN_MODE="${CLI_MODE:-${ECHO_MODE:-dev}}"
[[ "${ECHO_ALLOW_SHELL:-0}" == "1" || "$ALLOW_SHELL_CLI" -eq 1 ]] && RUN_MODE="full"
echo "      权限模式：$RUN_MODE（切换模式或隧道：echo-bridge --config）"
node "$SERVER_JS" --root "$ST_ROOT" --port "$PORT" --mode "$RUN_MODE" >/dev/null 2>&1 &
MCP_PID=$!

# 等待本地服务就绪
READY=0
for _ in $(seq 1 30); do
    if ! kill -0 "$MCP_PID" 2>/dev/null; then
        echo "错误：本地 MCP 服务启动失败，请检查端口 $PORT 是否被占用。"
        exit 1
    fi
    if [[ -f "$SECRET_FILE" ]]; then
        READY=1
        break
    fi
    sleep 0.3
done

if [[ "$READY" -ne 1 ]]; then
    echo "错误：等待 MCP 服务初始化超时。"
    exit 1
fi

SECRET="$(tr -d '\r\n' < "$SECRET_FILE")"

print_ready_banner() {
    local url="$1"
    local full="${url}/mcp/${SECRET}"
    if command -v termux-clipboard-set >/dev/null 2>&1; then
        printf '%s' "$full" | termux-clipboard-set 2>/dev/null || true
        COPIED_TIP="（已自动复制到手机剪贴板）"
    else
        COPIED_TIP="（长按上方链接复制即可）"
    fi
    echo ""
    print_commands_cheatsheet() {
    echo "--------------------------------------------"
    echo "  常用快捷命令（在 Termux 任意位置直接输入）："
    echo "    echo-bridge             直接启动回声之桥"
    echo "    echo-bridge --config    切换公网隧道 / 切换三档权限模式"
    echo "    echo-bridge --github    打开 GitHub 免密推送一键向导"
    echo "    echo-bridge --update    一键更新到最新版本"
    echo "    echo-bridge --reset     重新选择酒馆目录与全部配置"
    echo "    echo-bridge --help      查看本命令速查表"
    echo "  （不带 -- 也可以，例如直接输：echo-bridge update）"
    echo "--------------------------------------------"
}

if [[ "$SHOW_HELP" -eq 1 ]]; then
    echo ""
    echo "回声之桥 · Echo Bridge MCP 快捷命令速查"
    print_commands_cheatsheet
    echo "  临时指定模式：echo-bridge --mode creator | dev | full"
    echo ""
    exit 0
fi

if [[ "$DO_UPDATE" -eq 1 ]]; then
    echo ""
    echo "[回声之桥] 正在拉取最新版本 …"
    if ! command -v git >/dev/null 2>&1; then
        echo "错误：未检测到 git，请先运行 pkg install -y git。"
        exit 1
    fi
    if git -C "$SCRIPT_DIR" pull --ff-only; then
        chmod +x "$SCRIPT_DIR/start-termux.sh" 2>/dev/null || true
        echo "✓ 更新完成！直接输入 echo-bridge 即可启动最新版。"
    else
        echo "⚠ 自动更新失败，请检查网络连接或本地是否有未提交修改。"
        exit 1
    fi
    echo ""
    exit 0
fi
echo "============================================"
    echo "  ✓ 启动成功！复制下面完整地址填到 AI 客户端："
    echo ""
    echo "  $full"
    echo ""
    echo "  $COPIED_TIP"
    echo "  认证方式选择：No authentication（无认证）"
    if [[ "$TUNNEL_MODE" == "cf-quick" ]]; then
        echo "  提示：当前为临时隧道，重启会换地址；运行 echo-bridge --config 可改用永久固定网址"
    else
        echo "  ✓ 当前为永久固定网址，断网自动重连且无需重新导入"
    fi
    echo "--------------------------------------------"
    if [[ "$SHORTCUT_INSTALLED" -eq 1 ]]; then
        print_commands_cheatsheet
    fi
    echo "  ★ 保持此窗口运行；按 Ctrl+C 可随时停止"
    print_commands_cheatsheet() {
    echo "--------------------------------------------"
    echo "  常用快捷命令（在 Termux 任意位置直接输入）："
    echo "    echo-bridge             直接启动回声之桥"
    echo "    echo-bridge --config    切换公网隧道 / 切换三档权限模式"
    echo "    echo-bridge --github    打开 GitHub 免密推送一键向导"
    echo "    echo-bridge --update    一键更新到最新版本"
    echo "    echo-bridge --reset     重新选择酒馆目录与全部配置"
    echo "    echo-bridge --help      查看本命令速查表"
    echo "  （不带 -- 也可以，例如直接输：echo-bridge update）"
    echo "--------------------------------------------"
}

if [[ "$SHOW_HELP" -eq 1 ]]; then
    echo ""
    echo "回声之桥 · Echo Bridge MCP 快捷命令速查"
    print_commands_cheatsheet
    echo "  临时指定模式：echo-bridge --mode creator | dev | full"
    echo ""
    exit 0
fi

if [[ "$DO_UPDATE" -eq 1 ]]; then
    echo ""
    echo "[回声之桥] 正在拉取最新版本 …"
    if ! command -v git >/dev/null 2>&1; then
        echo "错误：未检测到 git，请先运行 pkg install -y git。"
        exit 1
    fi
    if git -C "$SCRIPT_DIR" pull --ff-only; then
        chmod +x "$SCRIPT_DIR/start-termux.sh" 2>/dev/null || true
        echo "✓ 更新完成！直接输入 echo-bridge 即可启动最新版。"
    else
        echo "⚠ 自动更新失败，请检查网络连接或本地是否有未提交修改。"
        exit 1
    fi
    echo ""
    exit 0
fi
echo "============================================"
    echo ""
}

echo "[4/4] 正在建立公网 HTTPS 隧道（模式：$TUNNEL_MODE），已启用断线自动重连…"

while true; do
    : > "$LOG_FILE"
    if [[ "$TUNNEL_MODE" == "cf-named" ]]; then
        cloudflared tunnel --no-autoupdate run --token "$CF_TUNNEL_TOKEN" >"$LOG_FILE" 2>&1 &
        CF_PID=$!
        sleep 2
        if kill -0 "$CF_PID" 2>/dev/null; then
            print_ready_banner "$CF_PUBLIC_URL"
            wait "$CF_PID" || true
        else
            echo "Cloudflare 固定隧道启动失败，日志如下："
            cat "$LOG_FILE"
        fi
    elif [[ "$TUNNEL_MODE" == "ngrok" ]]; then
        if [[ ! -f /etc/resolv.conf && -f "${PREFIX:-}/etc/resolv.conf" ]] && command -v proot >/dev/null 2>&1; then
            proot -b "$PREFIX/etc/resolv.conf:/etc/resolv.conf" ngrok http "http://127.0.0.1:$PORT" --url="https://${NGROK_DOMAIN}" --log=stdout >"$LOG_FILE" 2>&1 &
        else
            ngrok http "http://127.0.0.1:$PORT" --url="https://${NGROK_DOMAIN}" --log=stdout >"$LOG_FILE" 2>&1 &
        fi
        CF_PID=$!
        NGROK_READY=0
        for _ in $(seq 1 40); do
            if ! kill -0 "$CF_PID" 2>/dev/null; then
                break
            fi
            if grep -q "started tunnel" "$LOG_FILE" 2>/dev/null; then
                NGROK_READY=1
                break
            fi
            sleep 0.5
        done
        if [[ "$NGROK_READY" -eq 1 ]]; then
            print_ready_banner "https://${NGROK_DOMAIN}"
            wait "$CF_PID" || true
        else
            echo "ngrok 静态域名隧道连接失败，日志如下："
            tail -n 20 "$LOG_FILE"
            kill "$CF_PID" 2>/dev/null || true
        fi
    else
        cloudflared tunnel --url "http://127.0.0.1:$PORT" --no-autoupdate >"$LOG_FILE" 2>&1 &
        CF_PID=$!
        TUNNEL_URL=""
        for _ in $(seq 1 60); do
            if ! kill -0 "$CF_PID" 2>/dev/null; then
                break
            fi
            TUNNEL_URL="$(grep -oE 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' "$LOG_FILE" | head -n 1 || true)"
            [[ -n "$TUNNEL_URL" ]] && break
            sleep 0.5
        done
        if [[ -n "$TUNNEL_URL" ]]; then
            print_ready_banner "$TUNNEL_URL"
            wait "$CF_PID" || true
        else
            echo "未能获取到临时隧道地址，日志如下："
            cat "$LOG_FILE"
        fi
    fi

    if ! kill -0 "$MCP_PID" 2>/dev/null; then
        echo "错误：本地 MCP 服务已退出，停止重连。"
        exit 1
    fi
    echo "[重连守护] 检测到隧道断开，3 秒后自动重新拉起…"
    sleep 3
done