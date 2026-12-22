# Corewise Currency · dev

新版應用程式位於 [currency/](currency/README.md)。在該目錄執行 `npm ci` 和 `npm run dev` 可啟動本機測試。`npm run check:dev` 會產生獨立的開發用 Cloudflare Worker 並執行部署預演。測試站只使用瀏覽器中的示範資料，未接通實際扣款及行情。

本分支保留原始 Streamlit 程式供參考。以下為原專案說明。

---

# Scraped Currency Data

This Streamlit application scrapes currency exchange rates from the Bank of Taiwan and displays them in a user-friendly format.

## Features

- Displays the latest exchange rates for various currencies.
- Includes images of country flags for visual representation.
- Provides a link to the Bank of Taiwan's official exchange rates page.

## Technologies Used

- **Streamlit**: A framework for building web applications in Python.
- **Requests**: For making HTTP requests to fetch data from the web.
- **BeautifulSoup**: For parsing HTML and extracting data.
- **Pandas**: For data manipulation and analysis.

## How to Run

1. Clone the repository:
   ```bash
   git clone <repository-url>
   cd <repository-directory>
   ```

2. Install the required packages:
   ```bash
   pip install -r requirements.txt
   ```

3. Run the Streamlit application:
   ```bash
   streamlit run main.py
   ```

4. Open your browser and go to `http://localhost:8501` to view the application.

## License

This project is licensed under the MIT License.
