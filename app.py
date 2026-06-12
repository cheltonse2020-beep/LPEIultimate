from flask import Flask, render_template, request, jsonify
from flask_cors import CORS

app = Flask(__name__)
CORS(app)


@app.route("/")
def index():
    return render_template("index.html")


# ──────────────────────────────────────────────────────────────────────────────
# API: Dados históricos Copernicus ERA5
# GET /api/copernicus/historico?latitude=<lat>&longitude=<lng>&dias=<n>
# ──────────────────────────────────────────────────────────────────────────────
@app.route("/api/copernicus/historico")
def copernicus_historico():
    # Validar parâmetros
    try:
        lat  = float(request.args.get("latitude",  41.30))
        lng  = float(request.args.get("longitude", -7.74))
        dias = int(request.args.get("dias", 30))
    except (TypeError, ValueError):
        return jsonify({"erro": "Parâmetros inválidos. Use latitude, longitude e dias numéricos."}), 400

    if not (-90 <= lat <= 90) or not (-180 <= lng <= 180):
        return jsonify({"erro": "Coordenadas fora do intervalo válido."}), 400

    dias = max(7, min(dias, 90))  # limite: 7–90 dias

    try:
        from services.copernicus_service import obter_dados_historicos
        dados = obter_dados_historicos(lat, lng, dias)
        return jsonify(dados)

    except ImportError:
        return jsonify({
            "erro": (
                "Dependências ERA5 não instaladas. "
                "Execute: pip install cdsapi xarray netcdf4 pandas"
            )
        }), 503

    except Exception as exc:
        # Registar o erro no log do servidor mas devolver mensagem limpa ao cliente
        app.logger.error("[Copernicus] %s", exc)
        return jsonify({"erro": str(exc)}), 503


if __name__ == "__main__":
    app.run(debug=True)
