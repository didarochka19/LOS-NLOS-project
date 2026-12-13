"""Чтение уровня Wi-Fi сигнала (Windows / macOS / Linux), реальной сетевой телеметрии адаптера и симулятор."""
from __future__ import annotations

import ctypes
import os
import platform
import re
import shutil
import socket
import struct
import subprocess
import time
from dataclasses import asdict, dataclass, field

import numpy as np

SYSTEM = platform.system()  # 'Windows' | 'Darwin' | 'Linux'


@dataclass
class WifiReading:
    ok: bool = False
    rssi: float | None = None          # dBm
    rate: float | None = None          # Мбит/с
    rx_rate: float | None = None       # Мбит/с
    tx_rate: float | None = None       # Мбит/с
    signal_percent: float | None = None
    ssid: str | None = None
    bssid: str | None = None
    interface: str | None = None
    channel: str | None = None
    band: str | None = None
    radio_type: str | None = None
    method: str | None = None
    error: str | None = None
    location_blocked: bool = False
    extra: dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class LinkMetrics:
    wifi_up: bool = False
    adapter_name: str | None = None
    adapter_desc: str | None = None
    mac: str | None = None
    rx_link_mbps: float | None = None
    tx_link_mbps: float | None = None
    gateway: str | None = None
    rtt_ms: float | None = None
    ping_ok: bool | None = None
    rx_kbps: float | None = None
    tx_kbps: float | None = None
    in_octets: int | None = None
    out_octets: int | None = None
    rx_errors: int = 0
    tx_errors: int = 0

    def to_dict(self) -> dict:
        return asdict(self)


def percent_to_dbm(p: float) -> float:
    """Перевод качества сигнала Windows/nmcli (0–100 %) в dBm (приближение Microsoft)."""
    return round(p / 2.0 - 100.0, 1)


def band_from_channel(ch: str | None) -> str | None:
    if not ch:
        return None
    m = re.search(r"\d+", ch)
    if not m:
        return None
    n = int(m.group())
    return "2.4 ГГц" if n <= 14 else "5 ГГц"


def _first_float(s: str | None) -> float | None:
    if s is None:
        return None
    m = re.search(r"-?\d+(?:[.,]\d+)?", s)
    return float(m.group().replace(",", ".")) if m else None


def _decode(data: bytes) -> str:
    # Сначала UTF-8 (Windows 11 netsh отдаёт SSID/вывод в UTF-8), затем OEM/кириллические кодовые страницы
    encodings = ["utf-8"]
    if SYSTEM == "Windows":
        try:
            encodings.append(f"cp{ctypes.windll.kernel32.GetOEMCP()}")
        except Exception:
            pass
    encodings += ["cp866", "cp1251"]
    for enc in encodings:
        try:
            return data.decode(enc)
        except (UnicodeDecodeError, LookupError):
            continue
    return data.decode("utf-8", errors="replace")


def _run(cmd: list[str], timeout: float = 4.0) -> str:
    kwargs = {}
    if SYSTEM == "Windows":
        kwargs["creationflags"] = 0x08000000  # CREATE_NO_WINDOW
    proc = subprocess.run(cmd, capture_output=True, timeout=timeout, **kwargs)
    return _decode(proc.stdout or b"") + _decode(proc.stderr or b"")


# ---------------------------------------------------------------------------
# Реальная аппаратная телеметрия Wi-Fi адаптера и RTT до шлюза (Win32 IP Helper API)
# ---------------------------------------------------------------------------
if SYSTEM == "Windows":
    from ctypes import wintypes

    class _GUID(ctypes.Structure):
        _fields_ = [
            ("Data1", ctypes.c_ulong),
            ("Data2", ctypes.c_ushort),
            ("Data3", ctypes.c_ushort),
            ("Data4", ctypes.c_ubyte * 8),
        ]

    class _MIB_IF_ROW2(ctypes.Structure):
        _fields_ = [
            ("InterfaceLuid", ctypes.c_uint64),
            ("InterfaceIndex", wintypes.ULONG),
            ("InterfaceGuid", _GUID),
            ("Alias", ctypes.c_wchar * 257),
            ("Description", ctypes.c_wchar * 257),
            ("PhysicalAddressLength", wintypes.ULONG),
            ("PhysicalAddress", ctypes.c_ubyte * 32),
            ("PermanentPhysicalAddress", ctypes.c_ubyte * 32),
            ("Mtu", wintypes.ULONG),
            ("Type", wintypes.ULONG),
            ("TunnelType", wintypes.ULONG),
            ("MediaType", wintypes.ULONG),
            ("PhysicalMediumType", wintypes.ULONG),
            ("AccessType", wintypes.ULONG),
            ("DirectionType", wintypes.ULONG),
            ("InterfaceAndOperStatusFlags", ctypes.c_ubyte),
            ("OperStatus", wintypes.ULONG),
            ("AdminStatus", wintypes.ULONG),
            ("MediaConnectState", wintypes.ULONG),
            ("NetworkGuid", _GUID),
            ("ConnectionType", wintypes.ULONG),
            ("TransmitLinkSpeed", ctypes.c_uint64),
            ("ReceiveLinkSpeed", ctypes.c_uint64),
            ("InOctets", ctypes.c_uint64),
            ("InUcastPkts", ctypes.c_uint64),
            ("InNUcastPkts", ctypes.c_uint64),
            ("InDiscards", ctypes.c_uint64),
            ("InErrors", ctypes.c_uint64),
            ("InUnknownProtos", ctypes.c_uint64),
            ("InUcastOctets", ctypes.c_uint64),
            ("InMulticastOctets", ctypes.c_uint64),
            ("InBroadcastOctets", ctypes.c_uint64),
            ("OutOctets", ctypes.c_uint64),
            ("OutUcastPkts", ctypes.c_uint64),
            ("OutNUcastPkts", ctypes.c_uint64),
            ("OutDiscards", ctypes.c_uint64),
            ("OutErrors", ctypes.c_uint64),
            ("OutUcastOctets", ctypes.c_uint64),
            ("OutMulticastOctets", ctypes.c_uint64),
            ("OutBroadcastOctets", ctypes.c_uint64),
            ("OutQLen", ctypes.c_uint64),
        ]

    class _MIB_IPFORWARDROW(ctypes.Structure):
        _fields_ = [
            ("dwForwardDest", wintypes.DWORD),
            ("dwForwardMask", wintypes.DWORD),
            ("dwForwardPolicy", wintypes.DWORD),
            ("dwForwardNextHop", wintypes.DWORD),
            ("dwForwardIfIndex", wintypes.DWORD),
            ("dwForwardType", wintypes.DWORD),
            ("dwForwardProto", wintypes.DWORD),
            ("dwForwardAge", wintypes.DWORD),
            ("dwForwardNextHopAS", wintypes.DWORD),
            ("dwForwardMetric1", wintypes.DWORD),
            ("dwForwardMetric2", wintypes.DWORD),
            ("dwForwardMetric3", wintypes.DWORD),
            ("dwForwardMetric4", wintypes.DWORD),
            ("dwForwardMetric5", wintypes.DWORD),
        ]

    class _IP_OPTION_INFORMATION(ctypes.Structure):
        _fields_ = [
            ("Ttl", ctypes.c_ubyte),
            ("Tos", ctypes.c_ubyte),
            ("Flags", ctypes.c_ubyte),
            ("OptionsSize", ctypes.c_ubyte),
            ("OptionsData", ctypes.c_void_p),
        ]

    class _ICMP_ECHO_REPLY(ctypes.Structure):
        _fields_ = [
            ("Address", wintypes.DWORD),
            ("Status", wintypes.DWORD),
            ("RoundTripTime", wintypes.DWORD),
            ("DataSize", wintypes.USHORT),
            ("Reserved", wintypes.USHORT),
            ("Data", ctypes.c_void_p),
            ("Options", _IP_OPTION_INFORMATION),
        ]

    _iphlpapi = ctypes.WinDLL("iphlpapi")
    _iphlpapi.GetIfTable2.argtypes = [ctypes.POINTER(ctypes.c_void_p)]
    _iphlpapi.GetIfTable2.restype = wintypes.ULONG
    _iphlpapi.FreeMibTable.argtypes = [ctypes.c_void_p]
    _iphlpapi.GetBestRoute.argtypes = [wintypes.DWORD, wintypes.DWORD, ctypes.POINTER(_MIB_IPFORWARDROW)]
    _iphlpapi.GetBestRoute.restype = wintypes.DWORD
    _iphlpapi.IcmpCreateFile.restype = wintypes.HANDLE
    _iphlpapi.IcmpCloseHandle.argtypes = [wintypes.HANDLE]
    _iphlpapi.IcmpSendEcho.argtypes = [
        wintypes.HANDLE, wintypes.DWORD, ctypes.c_void_p, wintypes.WORD,
        ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD,
    ]
    _iphlpapi.IcmpSendEcho.restype = wintypes.DWORD


def _win_default_gateway() -> tuple[str | None, int | None]:
    try:
        route = _MIB_IPFORWARDROW()
        dest = struct.unpack("<I", socket.inet_aton("8.8.8.8"))[0]
        if _iphlpapi.GetBestRoute(dest, 0, ctypes.byref(route)) == 0:
            gw = socket.inet_ntoa(struct.pack("<I", route.dwForwardNextHop))
            if gw != "0.0.0.0":
                return gw, int(route.dwForwardIfIndex)
    except Exception:
        pass
    return None, None


def _win_ping(ip: str, timeout_ms: int = 600) -> tuple[bool, float | None]:
    handle = None
    try:
        handle = _iphlpapi.IcmpCreateFile()
        if not handle or handle == -1:
            return False, None
        payload = b"LOSNLOS_LAB_RTT_PROBE_0123456789"
        buf = ctypes.create_string_buffer(ctypes.sizeof(_ICMP_ECHO_REPLY) + len(payload) + 128)
        addr = struct.unpack("<I", socket.inet_aton(ip))[0]
        t0 = time.perf_counter()
        n = _iphlpapi.IcmpSendEcho(handle, addr, payload, len(payload), None, buf, len(buf), timeout_ms)
        wall_ms = (time.perf_counter() - t0) * 1000.0
        if n > 0:
            rep = _ICMP_ECHO_REPLY.from_buffer(buf)
            if rep.Status == 0:
                rtt = float(rep.RoundTripTime)
                # Если ОС округлила локальный RTT до 0 мс, берём измеренное время отклика
                return True, round(wall_ms if rtt == 0 else max(rtt, min(wall_ms, rtt + 0.9)), 2)
        return False, None
    except Exception:
        return False, None
    finally:
        if handle and handle != -1:
            _iphlpapi.IcmpCloseHandle(handle)


def _read_link_windows() -> LinkMetrics:
    lm = LinkMetrics()
    gw, route_idx = _win_default_gateway()
    lm.gateway = gw

    table_ptr = ctypes.c_void_p()
    if _iphlpapi.GetIfTable2(ctypes.byref(table_ptr)) == 0 and table_ptr.value:
        try:
            num = ctypes.c_ulong.from_address(table_ptr.value).value
            row_size = ctypes.sizeof(_MIB_IF_ROW2)
            base = table_ptr.value + 8
            chosen = None
            fallback = None
            for i in range(num):
                row = _MIB_IF_ROW2.from_address(base + i * row_size)
                is_hw = (row.InterfaceAndOperStatusFlags & 0x01) != 0
                if not is_hw or row.OperStatus != 1:
                    continue
                if row.Type == 71:  # IF_TYPE_IEEE80211 (Wi-Fi)
                    chosen = row
                    if route_idx and row.InterfaceIndex == route_idx:
                        break
                elif route_idx and row.InterfaceIndex == route_idx and fallback is None:
                    fallback = row
            target = chosen or fallback
            if target is not None:
                lm.wifi_up = target.Type == 71
                lm.adapter_name = target.Alias or None
                lm.adapter_desc = target.Description or None
                if target.PhysicalAddressLength:
                    lm.mac = ":".join(f"{target.PhysicalAddress[j]:02X}"
                                      for j in range(min(target.PhysicalAddressLength, 8)))
                if target.ReceiveLinkSpeed and target.ReceiveLinkSpeed < (1 << 60):
                    lm.rx_link_mbps = round(target.ReceiveLinkSpeed / 1e6, 1)
                if target.TransmitLinkSpeed and target.TransmitLinkSpeed < (1 << 60):
                    lm.tx_link_mbps = round(target.TransmitLinkSpeed / 1e6, 1)
                lm.in_octets = int(target.InOctets)
                lm.out_octets = int(target.OutOctets)
                lm.rx_errors = int(target.InErrors + target.InDiscards)
                lm.tx_errors = int(target.OutErrors + target.OutDiscards)
        finally:
            _iphlpapi.FreeMibTable(table_ptr)

    if gw:
        ok, rtt = _win_ping(gw)
        lm.ping_ok = ok
        lm.rtt_ms = rtt
    return lm


def _read_link_posix() -> LinkMetrics:
    lm = LinkMetrics()
    try:
        if os.path.exists("/proc/net/dev"):
            with open("/proc/net/dev", encoding="utf-8") as fh:
                for line in fh.readlines()[2:]:
                    if ":" not in line:
                        continue
                    name, rest = line.split(":", 1)
                    name = name.strip()
                    if name.startswith(("wl", "en")):
                        cols = rest.split()
                        if len(cols) >= 12:
                            lm.wifi_up = True
                            lm.adapter_name = name
                            lm.in_octets = int(cols[0])
                            lm.rx_errors = int(cols[2]) + int(cols[3])
                            lm.out_octets = int(cols[8])
                            lm.tx_errors = int(cols[10]) + int(cols[11])
                            break
    except OSError:
        pass
    return lm


class LinkProbe:
    """Хранит предыдущие счётчики байт для расчёта реального RX/TX трафика (Кбит/с)."""

    def __init__(self) -> None:
        self._prev_t: float | None = None
        self._prev_in: int | None = None
        self._prev_out: int | None = None

    def read(self) -> LinkMetrics:
        now = time.monotonic()
        lm = _read_link_windows() if SYSTEM == "Windows" else _read_link_posix()
        if lm.in_octets is not None and lm.out_octets is not None:
            if self._prev_t is not None and self._prev_in is not None and self._prev_out is not None:
                dt = max(now - self._prev_t, 0.2)
                d_in = max(0, lm.in_octets - self._prev_in)
                d_out = max(0, lm.out_octets - self._prev_out)
                lm.rx_kbps = round((d_in * 8.0) / (dt * 1000.0), 1)
                lm.tx_kbps = round((d_out * 8.0) / (dt * 1000.0), 1)
            self._prev_t = now
            self._prev_in = lm.in_octets
            self._prev_out = lm.out_octets
        return lm


# ---------------------------------------------------------------------------
# Windows: netsh wlan show interfaces (английская и русская локализации)
# ---------------------------------------------------------------------------
def _parse_netsh(text: str) -> WifiReading:
    blocks: list[dict] = []
    cur: dict = {}
    for line in text.splitlines():
        m = re.match(r"^\s*([^:]+?)\s*:\s*(.*)$", line)
        if not m:
            if not line.strip() and cur:
                blocks.append(cur)
                cur = {}
            continue
        key, val = m.group(1).strip().lower(), m.group(2).strip()
        if key in ("name", "имя") and cur:
            blocks.append(cur)
            cur = {}
        cur[key] = val
    if cur:
        blocks.append(cur)

    def pick(block: dict, *prefixes: str) -> str | None:
        for k, v in block.items():
            for p in prefixes:
                if k == p or k.startswith(p):
                    return v
        return None

    for b in blocks:
        signal = pick(b, "signal", "сигнал", "уровень сигнала")
        rssi = pick(b, "rssi")
        if signal is None and rssi is None:
            continue
        r = WifiReading(method="netsh wlan show interfaces")
        r.signal_percent = _first_float(signal)
        r.rssi = _first_float(rssi) if rssi else (
            percent_to_dbm(r.signal_percent) if r.signal_percent is not None else None)
        r.rx_rate = _first_float(pick(b, "receive rate", "скорость приема", "скорость приёма",
                                      "скорость получения"))
        r.tx_rate = _first_float(pick(b, "transmit rate", "скорость передачи"))
        r.rate = r.rx_rate or r.tx_rate
        r.ssid = b.get("ssid")
        r.bssid = pick(b, "ap bssid", "bssid")
        r.radio_type = pick(b, "radio type", "тип радио")
        r.interface = pick(b, "name", "имя") or pick(b, "description", "описание")
        r.channel = pick(b, "channel", "канал")
        band = pick(b, "band", "диапазон")
        r.band = band.replace(",", ".").replace("GHz", "ГГц") if band else band_from_channel(r.channel)
        r.ok = r.rssi is not None
        return r

    hint = "Wi-Fi не подключён или netsh не вернул уровень сигнала"
    location_blocked = False
    low = text.lower()
    if "location" in low or "расположен" in low or "местоположен" in low:
        location_blocked = True
        hint = (
            "Windows ограничивает доступ к RSSI через netsh без службы расположения. "
            "Откройте Win+R → ms-settings:privacy-location, включите «Службы определения местоположения» "
            "и «Разрешить классическим приложениям доступ к расположению», затем нажмите «Проверить Wi-Fi»."
        )
    elif "служба" in low or "service" in low:
        hint = "Служба автонастройки WLAN не запущена или нет Wi-Fi адаптера"
    return WifiReading(ok=False, error=hint, location_blocked=location_blocked,
                       method="netsh wlan show interfaces")


def _read_windows() -> WifiReading:
    return _parse_netsh(_run(["netsh", "wlan", "show", "interfaces"]))


# ---------------------------------------------------------------------------
# macOS
# ---------------------------------------------------------------------------
AIRPORT = ("/System/Library/PrivateFrameworks/Apple80211.framework/Versions/Current/"
           "Resources/airport")


def _read_macos() -> WifiReading:
    if os.path.exists(AIRPORT):
        text = _run([AIRPORT, "-I"])
        kv = {}
        for line in text.splitlines():
            if ":" in line:
                k, v = line.split(":", 1)
                kv[k.strip()] = v.strip()
        if "agrCtlRSSI" in kv:
            ch = kv.get("channel")
            return WifiReading(ok=True, rssi=_first_float(kv["agrCtlRSSI"]),
                               rate=_first_float(kv.get("lastTxRate")), ssid=kv.get("SSID"),
                               bssid=kv.get("BSSID"), interface="en0", channel=ch,
                               band=band_from_channel(ch), method="airport -I")
    text = _run(["system_profiler", "SPAirPortDataType"], timeout=8)
    m = re.search(r"Current Network Information:\s*\n\s*(.+?):\s*\n(.*?)(?:\n\s*\n|Other Local)",
                  text, re.S)
    if m:
        body = m.group(2)
        sig = re.search(r"Signal / Noise:\s*(-?\d+)\s*dBm", body)
        rate = re.search(r"Transmit Rate:\s*(\d+)", body)
        ch = re.search(r"Channel:\s*([^\n]+)", body)
        if sig:
            chs = ch.group(1).strip() if ch else None
            return WifiReading(ok=True, rssi=float(sig.group(1)),
                               rate=float(rate.group(1)) if rate else None,
                               ssid=m.group(1).strip(), channel=chs,
                               band=band_from_channel(chs), interface="en0",
                               method="system_profiler SPAirPortDataType")
    return WifiReading(ok=False, error="Не удалось получить данные Wi-Fi на macOS",
                       method="airport / system_profiler")


# ---------------------------------------------------------------------------
# Linux
# ---------------------------------------------------------------------------
def _read_linux() -> WifiReading:
    if shutil.which("iw"):
        devs = re.findall(r"Interface\s+(\S+)", _run(["iw", "dev"]))
        for dev in devs:
            text = _run(["iw", "dev", dev, "link"])
            sig = re.search(r"signal:\s*(-?\d+)", text)
            if sig:
                rate = re.search(r"(?:rx|tx) bitrate:\s*([\d.]+)", text)
                ssid = re.search(r"SSID:\s*(.+)", text)
                freq = re.search(r"freq:\s*([\d.]+)", text)
                band = None
                if freq:
                    band = "2.4 ГГц" if float(freq.group(1)) < 3000 else "5 ГГц"
                return WifiReading(ok=True, rssi=float(sig.group(1)),
                                   rate=float(rate.group(1)) if rate else None,
                                   ssid=ssid.group(1).strip() if ssid else None,
                                   interface=dev, band=band, method="iw dev link")
    try:
        with open("/proc/net/wireless", encoding="utf-8") as fh:
            for line in fh.readlines()[2:]:
                parts = line.split()
                if len(parts) >= 4:
                    level = float(parts[3].rstrip("."))
                    if level > 0:
                        level -= 256
                    return WifiReading(ok=True, rssi=level, interface=parts[0].rstrip(":"),
                                       method="/proc/net/wireless")
    except OSError:
        pass
    if shutil.which("nmcli"):
        text = _run(["nmcli", "-t", "-f", "IN-USE,SSID,SIGNAL,RATE,CHAN", "dev", "wifi"])
        for line in text.splitlines():
            if line.startswith("*"):
                parts = line.split(":")
                p = _first_float(parts[2]) if len(parts) > 2 else None
                if p is not None:
                    ch = parts[4] if len(parts) > 4 else None
                    return WifiReading(ok=True, rssi=percent_to_dbm(p), signal_percent=p,
                                       rate=_first_float(parts[3]) if len(parts) > 3 else None,
                                       ssid=parts[1], channel=ch, band=band_from_channel(ch),
                                       method="nmcli")
    return WifiReading(ok=False, error="Не найден активный Wi-Fi интерфейс (iw / nmcli)",
                       method="iw / proc / nmcli")


def read_wifi() -> WifiReading:
    try:
        if SYSTEM == "Windows":
            return _read_windows()
        if SYSTEM == "Darwin":
            return _read_macos()
        return _read_linux()
    except FileNotFoundError:
        return WifiReading(ok=False, error="Системная утилита для чтения Wi-Fi не найдена")
    except subprocess.TimeoutExpired:
        return WifiReading(ok=False, error="Превышено время ожидания ответа Wi-Fi утилиты")
    except Exception as exc:  # noqa: BLE001
        return WifiReading(ok=False, error=f"Ошибка чтения Wi-Fi: {exc}")


# ---------------------------------------------------------------------------
# Симулятор
# ---------------------------------------------------------------------------
class SignalSimulator:
    """Генерирует правдоподобный RSSI раз в секунду для сценариев LOS / NLOS."""

    TARGET = {"los": -47.0, "nlos": -72.0}

    def __init__(self, seed: int | None = None) -> None:
        self.rng = np.random.default_rng(seed)
        self.scenario = "los"
        self.level = self.TARGET["los"]

    def set_scenario(self, scenario: str) -> None:
        self.scenario = scenario

    def next(self) -> tuple[float, float]:
        target = self.TARGET[self.scenario]
        self.level += (target - self.level) * 0.35 + self.rng.normal(0, 0.3)
        if self.scenario == "los":
            v = self.level + self.rng.normal(0, 1.0)
        else:
            v = self.level + self.rng.normal(0, 4.2)
            if self.rng.random() < 0.18:
                v -= self.rng.uniform(5, 12)
        v = float(np.clip(round(v), -100, -25))
        rate = float(np.clip((v + 95) ** 2 * 0.35 + self.rng.normal(0, 12), 6.5, 866.7))
        return v, round(rate, 1)
