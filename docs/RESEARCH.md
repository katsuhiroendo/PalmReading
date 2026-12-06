# 調査と知識ベース

運用データは [knowledge.json](../public/knowledge.json) に格納する。出典と適用範囲は GUI の「参考文献」で閲覧できる。鑑定文は同じファイルのルールとテーマから組み立て、仕様を更新するときはバージョンも更新する。

- 生命線の長さと死亡年齢の関係は Lucas ほかの標本では有意でなかった。添付の要約にある研究の結論を、手相の全主張の検証に一般化しない。[Lucas ほか](https://researchnow-admin.flinders.edu.au/ws/portalfiles/portal/16380302/Lucas_Predicting_P2019.pdf)
- ALSの論文は探索的な後ろ向き研究で、添付の5年生存率の数値は採用していない。性格判定の Herbert らの記述は、論文を特定できる書誌情報がないため根拠に使っていない。[Anand ほか](https://pmc.ncbi.nlm.nih.gov/articles/PMC7195958/)
- Park らの形態分類は分岐や合流を記述するための参考とした。アプリの測定値に医学的な意味を付与しない。[Park ほか](https://pmc.ncbi.nlm.nih.gov/articles/PMC2998791/)
- 方向に基づく掌線強調を参考に、機械学習で得たランドマークと古典的画像処理を組み合わせた。認証用の撮影条件と本アプリのカメラ条件は異なる。[掌線の方向特徴を使った研究](https://pmc.ncbi.nlm.nih.gov/articles/PMC12453761/) [MediaPipe Hands](https://arxiv.org/abs/2006.10214)
- Forer の実験は、個人向けに見える一般的な記述に対する反応を検討した。鑑定文は伝統的な象徴として表示し、本人が答えを考える問いを添える。[Forer](https://doi.org/10.1037/h0059240)
- 鑑定文（2.0.0）は、日本語の手相解説（ゼクシィ、Oggi、TVBS など）と英語圏のパーミストリー解説（HowStuffWorks、Old Farmer's Almanac、Numerologist など）を照らし合わせ、共通する解釈だけを採用した。出典は knowledge.json の `sources` に記録している。
