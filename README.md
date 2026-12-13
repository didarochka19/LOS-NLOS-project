# LOS/NLOS Lab — Телеметрия и классификация радиосигнала

Веб-приложение для учебного проекта по машинному обучению: мониторинг Wi-Fi сигнала в реальном времени и классификация условий распространения радиоволн на **LOS** (прямая видимость) и **NLOS** (препятствие / отражённый сигнал) с помощью **pandas**, **SVM (RBF + StandardScaler)** и **Random Forest**.

## Структура проекта

```text
.
├── DESIGN.md                # Спецификация дизайн-системы
├── README.md
├── backend/                 # FastAPI + pandas + scikit-learn + модуль Wi-Fi
│   ├── app/
│   │   ├── main.py          # REST API и жизненный цикл приложения
│   │   ├── ml.py            # Генерация датасета, признаки, обучение SVM и RF
│   │   ├── wifi.py          # Чтение Wi-Fi (Windows / macOS / Linux) + симулятор
│   │   ├── telemetry.py     # Фоновый опрос 1 Гц и онлайн-классификация
│   │   └── coverage.py      # 2D-модель аудитории и точки замеров
│   ├── data/                # Создаётся автоматически (dataset.csv, models.joblib, metrics.json)
│   └── requirements.txt
└── frontend/                # React + Vite + Tailwind CSS + Recharts
    ├── src/
    │   ├── App.jsx
    │   ├── api.js
    │   ├── components/ui.jsx
    │   └── tabs/            # Живой эфир, Арена моделей, Карта покрытия, Тест на своём CSV
    └── package.json
```

## Разделы приложения

1. **Живой эфир** — график RSSI (dBm) и скользящего стандартного отклонения σ в реальном времени (1 Гц), индикатор канала (`LOS` / `NLOS`), уверенность модели, переключение активной модели (`Random Forest` / `SVM`), таблица признаков окна (`rssi_curr`, `rssi_mean`, `rssi_std`, `rssi_min`, `rssi_max`, `rssi_diff`), запись замеров в датасет и управление симуляцией.
2. **Арена моделей** — сравнение SVM и Random Forest (`Accuracy`, `Precision`, `Recall`, `F1-score`, кросс-валидация), матрицы ошибок, важность признаков (Random Forest), пространство признаков и переобучение моделей.
3. **Карта покрытия** — интерактивный 2D-план аудитории с препятствиями, путями распространения и точками замеров.
4. **Тест на своём CSV** — загрузка `.csv` (6 признаков окна или временной ряд с колонкой `rssi`), пакетная классификация через pandas и скачивание результата (`.csv`).

## Требования

- Python 3.10+
- Node.js 18+ (LTS) и npm

## Установка и запуск

### 1. Бэкенд (FastAPI, порт `8000`)

**Windows (PowerShell):**
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\pip install -r requirements.txt
.\.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

**macOS / Linux:**
```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

При первом запуске бэкенд автоматически сгенерирует синтетический датасет (`backend/data/dataset.csv`), обучит модели SVM и Random Forest и сохранит метрики.

> **Примечание для Windows (реальный Wi-Fi):** команда `netsh wlan show interfaces` в Windows 11 требует включённого доступа к расположению (*Параметры → Конфиденциальность и защита → Расположение*). Если адаптер недоступен, приложение автоматически использует режим **«Симуляция»** с кнопками **«Сымитировать LOS»** и **«Сымитировать препятствие (NLOS)»**.

### 2. Фронтенд (React + Vite, порт `5173`)

Откройте второй терминал в корне проекта:

**Windows (PowerShell):**
```powershell
cd frontend
npm.cmd install
npm.cmd run dev
```

*(В командной строке `cmd` или на macOS / Linux используйте `npm install` и `npm run dev`.)*

После запуска откройте в браузере: **http://127.0.0.1:5173**
