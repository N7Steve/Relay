# Tells the bank references kept in an entry's notes from what the user wrote
# there. A reference takes a whole line, in the format agents are asked to use
# (config/mcp/instructions.md): "Account alias · DD/MM/YYYY · Bank concept ·
# Signed amount and currency", optionally followed by "· Ref. <id>", or a line
# with only "Ref. <id>". It locates the movement in the bank's records and says
# nothing about its meaning. Any other text is taken as the user's: a
# reference in an unknown format counts as meaningful, never the reverse.
module Entry::BankReferenceNotes
  AMOUNT = /[+\-−–]?\s*\d[\d.,\s]*/
  CURRENCY = /[A-Z]{3}|\p{Sc}/
  IDENTIFIER = /Ref\.\s*\S[^·]*/
  LINE = /\A(?:[^·]+·\s*\d{2}\/\d{2}\/\d{4}\s*·.+·\s*#{AMOUNT}(?:#{CURRENCY})(?:\s*·\s*#{IDENTIFIER})?|#{IDENTIFIER})\z/

  # The notes without their reference lines; nil when nothing else is left.
  def self.interpretive(notes)
    notes.to_s.split(/\R/).map(&:strip).reject { |line| line.blank? || line.match?(LINE) }.join("\n").presence
  end
end
