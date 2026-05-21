## INSTALL Commands pnpm

pnpm install
pnpm build
npm install -g .
omniroute

## INSTALL Commands npm

npm install --include=dev
npm fund
npm run build
npm run start


cloudflared tunnel --url http://localhost:20128


## Fix it commands
    Remove-Item -Recurse -Force node_modules

##      ghost node process
        Get-Process node -ErrorAction SilentlyContinue | Stop-Process -Force 
        taskkill /f /im node.exe

## Electron

export CSC_LINK=D:\OmniRoute\cert.pfx
export CSC_KEY_PASSWORD=16234
npm run electron:build:win

# 🐳 Redis Setup Guide

🐳 Workflow 1: Redis with Docker (recommended)
▶️ Run Redis server
docker run -d ^
--name redis-server ^
-p 6379:6379 ^
redis:7-alpine

    🔍 Check if Redis is running
        docker ps

    🧪 Test Redis connection
        docker exec -it redis-server redis-cli

    ⛔ Stop Redis
        docker stop redis-server

    🗑 Remove container
        docker rm redis-server

    📦 Persistent Redis (with volume)
        docker run -d `
        --name redis-server `
        -p 6379:6379 `
        -v redis-data:/data `
        redis:7-alpine `
        redis-server --appendonly yes

🖥️ Workflow 2: Redis without Docker (Windows native)
▶️ Install Redis in WSL (Ubuntu)
sudo apt update
sudo apt install redis-server -y

    ▶️ Start Redis server
        sudo service redis-server start

        or:

        redis-server

    🧪 Test Redis
        redis-cli ping

        Expected:

        PONG

    ⛔ Stop Redis
        sudo service redis-server stop
