from flask import Flask, render_template, request, jsonify
from flask_cors import CORS
import urllib.request
import json
from datetime import date, timedelta

app = Flask(__name__)
CORS(app)


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/copernicus/historico")
def copernicus_historico():
    try:
        lat  = float(request.args.get("latitude",  41.30))
        lng  = float(request.args.get("longitude", -7.74))
        dias = int(request.args.get("dias", 30))
    except (TypeError, ValueError):
        return jsonify({"erro": "Parâmetros inválidos."}), 400

    if not (-90 <= lat <= 90) or not (-180 <= lng <= 180):
        return jsonify({"erro": "Coordenadas fora do intervalo válido."}), 400

    dias = max(7, min(dias, 90))

    data_fim    = date.today() - timedelta(days=1)
    data_inicio = data_fim - timedelta(days=dias - 1)

    url = (
        "https://archive-api.open-meteo.com/v1/archive"
        f"?latitude={lat:.4f}&longitude={lng:.4f}"
        f"&start_date={data_inicio}&end_date={data_fim}"
        "&daily=temperature_2m_mean,precipitation_sum,soil_moisture_0_to_7cm_mean"
        "&timezone=auto"
    )

    try:
        with urllib.request.urlopen(url, timeout=15) as resp:
            dados_raw = json.loads(resp.read().decode())

        daily = dados_raw.get("daily", {})
        datas         = daily.get("time", [])
        temperatura   = [round(v, 1) if v is not None else 0 for v in daily.get("temperature_2m_mean", [])]
        precipitacao  = [round(v, 1) if v is not None else 0 for v in daily.get("precipitation_sum", [])]
        humidade_solo = [round(v * 100, 1) if v is not None else 0 for v in daily.get("soil_moisture_0_to_7cm_mean", [])]

        return jsonify({
            "datas":        datas,
            "temperatura":  temperatura,
            "precipitacao": precipitacao,
            "humidadeSolo": humidade_solo,
            "fonte":        "Open-Meteo Historical Archive (dados reais)",
            "periodo": {
                "inicio": str(data_inicio),
                "fim":    str(data_fim),
            }
        })

    except Exception as exc:
        app.logger.error("[Open-Meteo] %s", exc)
        return jsonify({"erro": f"Erro ao obter dados Open-Meteo: {str(exc)}"}), 503


if __name__ == "__main__":
    app.run(debug=True)
