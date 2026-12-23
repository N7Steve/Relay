require "test_helper"

class Entry::BankReferenceNotesTest < ActiveSupport::TestCase
  test "drops reference lines in the documented format" do
    [
      "Cuenta corriente · 14/11/2026 · COMERCIO EJEMPLO · −12,34 €",
      "Nómina · 01/12/2026 · TRANSF. A · B SL · +1.234,56 EUR · Ref. 2026/1155-A",
      "Checking · 14/11/2026 · SHOP · -12.34 USD",
      "Ref. 00123",
      "  Cuenta corriente · 14/11/2026 · A · −1,00 €  \r\nCuenta corriente · 15/11/2026 · B · −2,00 €",
      "", nil
    ].each { |notes| assert_nil Entry::BankReferenceNotes.interpretive(notes), notes.inspect }
  end

  test "keeps everything else" do
    [
      "Regalo de Ana",
      "Pagado a medias · 14/11/2026",
      "Cuenta corriente · 14/11/2026 · COMERCIO · 12,34 € a devolver",
      "Ref. 00123 · devolver a Ana"
    ].each { |notes| assert_equal notes, Entry::BankReferenceNotes.interpretive(notes) }
    assert_equal "Regalo\nde Ana", Entry::BankReferenceNotes.interpretive("Regalo\nCuenta · 14/11/2026 · A · −1,00 €\n\nde Ana ")
  end
end
