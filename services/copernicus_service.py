"""
Serviço de dados históricos via Copernicus ERA5 (CDS API).

Pré-requisito: ficheiro ~/.cdsapirc com:
    url: https://cds.climate.copernicus.eu/api
    key: <UID>:<API-KEY>

Registo gratuito em: https://cds.climate.copernicus.eu/
"""

import os
import tempfile
import numpy as np
import pandas as pd
from datetime import datetime, timedelta


def obter_dados_historicos(latitude: float, longitude: float, dias: int = 30) -> dict:
    """
    Obtém dados climáticos históricos ERA5 do Copernicus CDS para um ponto geográfico.

    Parâmetros
    ----------
    latitude  : float  – latitude do ponto (graus decimais)
    longitude : float  – longitude do ponto (graus decimais)
    dias      : int    – nº de dias anteriores a obter (padrão 30)

    Retorna
    -------
    dict com chaves: datas, temperatura, precipitacao, humidadeSolo, fonte
    """
    import cdsapi          # importação aqui para não falhar se não instalado
    import xarray as xr   # idem

    # ERA5 tem um atraso de ~5 dias em relação à data atual
    data_fim = datetime.utcnow() - timedelta(days=5)
    data_inicio = data_fim - timedelta(days=dias - 1)

    # Datas completas para extrair anos/meses/dias únicos
    datas_periodo = pd.date_range(data_inicio.date(), data_fim.date(), freq="D")
    anos  = sorted(set(str(d.year)              for d in datas_periodo))
    meses = sorted(set(str(d.month).zfill(2)   for d in datas_periodo))
    dias_lista = [str(d).zfill(2) for d in range(1, 32)]

    # Bounding box mínima: ±0.25° à volta do ponto
    bbox = [
        round(latitude  + 0.25, 4),   # North
        round(longitude - 0.25, 4),   # West
        round(latitude  - 0.25, 4),   # South
        round(longitude + 0.25, 4),   # East
    ]

    tmp_file = tempfile.mktemp(suffix=".nc")

    try:
        # Ligação ao CDS (lê ~/.cdsapirc automaticamente)
        c = cdsapi.Client(quiet=True, progress=False)

        c.retrieve(
            "reanalysis-era5-single-levels",
            {
                "product_type": "reanalysis",
                "variable": [
                    "2m_temperature",
                    "total_precipitation",
                    "volumetric_soil_water_layer_1",
                ],
                "year":  anos,
                "month": meses,
                "day":   dias_lista,
                "time": ["00:00", "06:00", "12:00", "18:00"],
                "area": bbox,
                "format": "netcdf",
            },
            tmp_file,
        )

        ds = xr.open_dataset(tmp_file)

        # Selecionar ponto mais próximo das coordenadas pedidas
        ds_ponto = ds.sel(latitude=latitude, longitude=longitude, method="nearest")

        # Converter para DataFrame e agregar por dia (média diária)
        df = ds_ponto.to_dataframe().reset_index().set_index("time")
        df_diario = df.resample("D").mean()

        # Filtrar só o período pedido
        df_diario = df_diario[
            (df_diario.index >= pd.Timestamp(data_inicio.date())) &
            (df_diario.index <= pd.Timestamp(data_fim.date()))
        ]

        datas = [d.strftime("%Y-%m-%d") for d in df_diario.index]

        # ── Temperatura: Kelvin → Celsius ───────────────────────────────────
        temp_col = next((c for c in ["t2m", "2m_temperature"] if c in df_diario.columns), None)
        if temp_col:
            temperatura = [
                round(float(v) - 273.15, 1) if pd.notna(v) else None
                for v in df_diario[temp_col]
            ]
        else:
            temperatura = [None] * len(datas)

        # ── Precipitação: m/h → mm/dia ──────────────────────────────────────
        # ERA5 "tp" é precipitação acumulada por hora (m); média de 4 obs × 24h ≈ total diário
        prec_col = next((c for c in ["tp", "total_precipitation"] if c in df_diario.columns), None)
        if prec_col:
            precipitacao = [
                round(max(float(v) * 1000 * 24, 0), 2) if pd.notna(v) else None
                for v in df_diario[prec_col]
            ]
        else:
            precipitacao = [None] * len(datas)

        # ── Humidade do Solo: m³/m³ → % ─────────────────────────────────────
        soil_col = next((c for c in ["swvl1", "volumetric_soil_water_layer_1"] if c in df_diario.columns), None)
        if soil_col:
            humidade_solo = [
                round(float(v) * 100, 1) if pd.notna(v) else None
                for v in df_diario[soil_col]
            ]
        else:
            humidade_solo = [None] * len(datas)

        ds.close()

        return {
            "fonte": "ERA5 / Copernicus Climate Data Store",
            "latitude": latitude,
            "longitude": longitude,
            "periodo": {
                "inicio": data_inicio.strftime("%Y-%m-%d"),
                "fim":    data_fim.strftime("%Y-%m-%d"),
            },
            "datas":        datas,
            "temperatura":  temperatura,
            "precipitacao": precipitacao,
            "humidadeSolo": humidade_solo,
        }

    finally:
        if os.path.exists(tmp_file):
            os.remove(tmp_file)
