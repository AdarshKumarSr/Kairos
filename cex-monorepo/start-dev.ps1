Write-Host "=== Kairos CEX: Starting All Services ===" -ForegroundColor Cyan

# 1. Start Docker containers (TimescaleDB Postgres + Redis)
Write-Host "`n[1/2] Ensuring Docker containers (DB + Redis) are running..." -ForegroundColor Yellow
docker compose up -d

# 2. Launch all services concurrently in this single terminal
Write-Host "`n[2/2] Launching all 6 application services with live logs..." -ForegroundColor Green
Write-Host "Press Ctrl + C anytime to stop all services simultaneously.`n" -ForegroundColor DarkGray

npm run dev:all
